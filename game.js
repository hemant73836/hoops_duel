// HOOPS DUEL — 1v1 Pure Shooting Basketball Arena

const SPOTS = [
  { name: 'PAINT', x: 700, pts: 2, defaultAngle: 69 },
  { name: 'FREE THROW', x: 565, pts: 2, defaultAngle: 64 },
  { name: 'ELBOW', x: 430, pts: 2, defaultAngle: 61 },
  { name: 'WING 3PT', x: 300, pts: 3, defaultAngle: 58 },
  { name: 'LOGO 3PT', x: 175, pts: 3, defaultAngle: 57 },
];

const SWEET_SPOT = 0.74;

class HoopsDuelGame {
  constructor() {
    this.canvas = document.getElementById('court-canvas');
    this.ctx = this.canvas.getContext('2d');

    this.net = new SpringNet(COURT.hoopX, COURT.hoopY, COURT.rimRadius);
    this.particles = new ParticleSystem();
    this.balls = [];

    // Game State
    this.mode = 'local_sim'; // 'local_sim' | 'local_turn' | 'cpu' | 'online'
    this.phase = 'menu'; // 'menu' | 'countdown' | 'playing' | 'gameover'
    this.countdownTimer = 0;
    this.lastCountdownNum = 0;
    this.matchTime = 60;
    this.turnClock = 10;
    this.activeTurn = 1; // 1 or 2 for local_turn
    this.turnWaitResolve = false;
    this.roundsTotal = 8; // per player in turn-based
    this.screenShake = 0;
    this.buzzerFlash = 0;
    this.crowdExcitement = 0.15;
    this.crowdWaveTime = 0;

    // Players
    this.players = {
      1: this._createPlayer(1, 'PLAYER 1', '#38bdf8', '#0284c7', '01'),
      2: this._createPlayer(2, 'PLAYER 2', '#fb7185', '#e11d48', '02'),
    };

    // AI state for CPU mode
    this.aiTimer = 1.2;
    this.aiCharging = false;
    this.aiTargetMeter = SWEET_SPOT;

    // Online WebSocket + WebRTC P2P state
    this.ws = null;
    this.rtcPeer = null;
    this.rtcChannel = null;
    this.mySlot = 1;
    this.roomCode = '';
    this.rttMs = 0;
    this.pingInterval = null;
    this.pendingRoomJoin = new URLSearchParams(window.location.search).get('room') || '';
    this.serverInfo = null;

    // Pre-generate crowd seats for arena backdrop
    this.crowd = this._generateCrowd();
    this.woodPlanks = this._generateWoodPlanks();

    this._bindUI();
    this._bindInputs();
    this._resizeCanvas();
    window.addEventListener('resize', () => {
      this._resizeCanvas();
      this._syncTouchDeck();
    });
    window.addEventListener('orientationchange', () => {
      setTimeout(() => {
        this._resizeCanvas();
        this._syncTouchDeck();
      }, 120);
    });
    if (window.ResizeObserver) {
      new ResizeObserver(() => this._resizeCanvas()).observe(this.canvas.parentElement);
    }

    this.lastFrame = performance.now();
    requestAnimationFrame((now) => this._loop(now));

    // Auto-open online lobby if user arrived via ?room=CODE invite link
    if (this.pendingRoomJoin) {
      this.el.menuOverlay.classList.add('hidden');
      this.el.onlineOverlay.classList.remove('hidden');
      this._connectWebSocket(this.pendingRoomJoin.trim().toUpperCase());
    }
  }

  _createPlayer(id, name, color, darkColor, jersey) {
    return {
      id,
      name,
      color,
      darkColor,
      jersey,
      score: 0,
      makes: 0,
      attempts: 0,
      streak: 0,
      spotIdx: 0,
      shotsTakenInTurnMode: 0,
      angleDeg: SPOTS[0].defaultAngle,
      charging: false,
      meter: 0,
      meterDir: 1,
      jumpTimer: 0,
      cooldown: 0,
      aimUp: false,
      aimDown: false,
      isRemote: false,
      isCPU: false,
    };
  }

  _generateCrowd() {
    const people = [];
    const colors = ['#1e293b', '#334155', '#0f172a', '#1e3a5f', '#4c1d3d', '#273549'];
    const accentShirts = ['#38bdf8', '#fb7185', '#facc15', '#94a3b8', '#cbd5e1'];
    for (let row = 0; row < 3; row++) {
      const yBase = 165 + row * 48;
      const step = 34 + row * 3;
      for (let x = 25; x < COURT.width - 25; x += step) {
        const jitterX = x + (Math.random() - 0.5) * 10;
        const hasAccent = Math.random() < 0.28;
        people.push({
          x: jitterX,
          y: yBase + (Math.random() - 0.5) * 6,
          scale: 0.78 + row * 0.11,
          color: hasAccent
            ? accentShirts[Math.floor(Math.random() * accentShirts.length)]
            : colors[Math.floor(Math.random() * colors.length)],
          phase: Math.random() * Math.PI * 2,
        });
      }
    }
    return people;
  }

  _generateWoodPlanks() {
    const planks = [];
    for (let i = 0; i < 16; i++) {
      planks.push({
        tone: i % 2 === 0 ? '#b46a2c' : '#a86026',
        offset: (i * 137) % 240,
      });
    }
    return planks;
  }

  _resizeCanvas() {
    const rect = this.canvas.parentElement.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.canvas.width = Math.max(1, Math.floor(rect.width * dpr));
    this.canvas.height = Math.max(1, Math.floor(rect.height * dpr));
    this.dpr = dpr;
  }

  // ==================== UI & LOBBY ====================

  _bindUI() {
    this.el = {
      menuOverlay: document.getElementById('menu-overlay'),
      onlineOverlay: document.getElementById('online-overlay'),
      gameoverOverlay: document.getElementById('gameover-overlay'),
      p1Card: document.getElementById('p1-card'),
      p2Card: document.getElementById('p2-card'),
      p1Name: document.getElementById('p1-name'),
      p2Name: document.getElementById('p2-name'),
      p1Score: document.getElementById('p1-score'),
      p2Score: document.getElementById('p2-score'),
      p1Stats: document.getElementById('p1-stats'),
      p2Stats: document.getElementById('p2-stats'),
      p1Streak: document.getElementById('p1-streak'),
      p2Streak: document.getElementById('p2-streak'),
      clock: document.getElementById('hud-clock'),
      modeTag: document.getElementById('hud-mode-tag'),
      turnIndicator: document.getElementById('hud-turn'),
      controlsStrip: document.getElementById('controls-strip'),
      btnMusic: document.getElementById('btn-music'),
      btnSfx: document.getElementById('btn-sfx'),
      volSlider: document.getElementById('volume-slider'),
      onlineStatus: document.getElementById('online-status'),
      roomWaitingBox: document.getElementById('room-waiting-box'),
      displayRoomCode: document.getElementById('display-room-code'),
      inviteLinkInput: document.getElementById('invite-link-input'),
      btnCopyInvite: document.getElementById('btn-copy-invite'),
      waitingNote: document.getElementById('waiting-note'),
      netBadge: document.getElementById('net-badge'),
      roomCodeInput: document.getElementById('room-code-input'),
      playerNameInput: document.getElementById('player-name-input'),
      winnerKicker: document.getElementById('winner-kicker'),
      winnerTitle: document.getElementById('winner-title'),
      finalP1Label: document.getElementById('final-p1-label'),
      finalP2Label: document.getElementById('final-p2-label'),
      finalP1Score: document.getElementById('final-p1-score'),
      finalP2Score: document.getElementById('final-p2-score'),
      finalP1Pct: document.getElementById('final-p1-pct'),
      finalP2Pct: document.getElementById('final-p2-pct'),
      touchDeck: document.getElementById('touch-deck'),
      touchPadP1: document.getElementById('touch-pad-p1'),
      touchPadP2: document.getElementById('touch-pad-p2'),
      btnTouchP1: document.getElementById('btn-touch-p1'),
      btnTouchP2: document.getElementById('btn-touch-p2'),
      touchP1Label: document.getElementById('touch-p1-label'),
    };

    document.querySelectorAll('[data-mode]').forEach((btn) => {
      btn.addEventListener('click', () => {
        window.soundEngine.playClick();
        window.soundEngine.startMusic();
        this.startMatch(btn.dataset.mode);
      });
    });

    document.getElementById('btn-open-online').addEventListener('click', () => {
      window.soundEngine.playClick();
      window.soundEngine.startMusic();
      this.el.menuOverlay.classList.add('hidden');
      this.el.onlineOverlay.classList.remove('hidden');
      this._connectWebSocket();
    });

    document.getElementById('btn-online-back').addEventListener('click', () => {
      window.soundEngine.playClick();
      this._closeWebSocket();
      this.el.onlineOverlay.classList.add('hidden');
      this.el.menuOverlay.classList.remove('hidden');
    });

    try {
      const savedName = localStorage.getItem('hoops_name');
      if (savedName) this.el.playerNameInput.value = savedName;
    } catch {}
    this.el.playerNameInput.addEventListener('input', () => {
      try {
        localStorage.setItem('hoops_name', this.el.playerNameInput.value.trim());
      } catch {}
    });

    const getNick = () => (this.el.playerNameInput ? this.el.playerNameInput.value.trim() : '');

    document.getElementById('btn-create-room').addEventListener('click', () => {
      window.soundEngine.playClick();
      this._sendWS({ type: 'create_room', name: getNick() });
    });

    document.getElementById('btn-join-room').addEventListener('click', () => {
      window.soundEngine.playClick();
      const code = this.el.roomCodeInput.value.trim().toUpperCase();
      if (code.length < 3) {
        this.el.onlineStatus.textContent = 'Enter a 4-letter room code first.';
        return;
      }
      this._sendWS({ type: 'join_room', code, name: getNick() });
    });

    document.getElementById('btn-quick-match').addEventListener('click', () => {
      window.soundEngine.playClick();
      this._sendWS({ type: 'quick_match', name: getNick() });
    });

    this.el.btnCopyInvite.addEventListener('click', async () => {
      window.soundEngine.playClick();
      const val = this.el.inviteLinkInput.value;
      if (!val) return;
      try {
        await navigator.clipboard.writeText(val);
        this.el.btnCopyInvite.textContent = 'Copied!';
      } catch {
        this.el.inviteLinkInput.select();
        document.execCommand('copy');
        this.el.btnCopyInvite.textContent = 'Copied!';
      }
      setTimeout(() => {
        this.el.btnCopyInvite.textContent = 'Copy Link';
      }, 1600);
    });

    document.getElementById('btn-menu').addEventListener('click', () => {
      window.soundEngine.playClick();
      this.returnToMenu();
    });

    document.getElementById('btn-gameover-menu').addEventListener('click', () => {
      window.soundEngine.playClick();
      this.returnToMenu();
    });

    document.getElementById('btn-rematch').addEventListener('click', () => {
      window.soundEngine.playClick();
      if (this.mode === 'online') {
        this._sendWS({ type: 'rematch' });
        this.el.winnerKicker.textContent = 'WAITING FOR OPPONENT...';
      } else {
        this.startMatch(this.mode);
      }
    });

    this.el.btnMusic.addEventListener('click', () => {
      window.soundEngine.init();
      const next = !window.soundEngine.musicEnabled;
      window.soundEngine.setMusicEnabled(next);
      this.el.btnMusic.innerHTML = `🎵 <span class="btn-text">Music: ${next ? 'ON' : 'OFF'}</span>`;
      this.el.btnMusic.classList.toggle('active', next);
      window.soundEngine.playClick();
    });

    this.el.btnSfx.addEventListener('click', () => {
      window.soundEngine.init();
      const next = !window.soundEngine.sfxEnabled;
      window.soundEngine.setSfxEnabled(next);
      this.el.btnSfx.innerHTML = `🔊 <span class="btn-text">SFX: ${next ? 'ON' : 'OFF'}</span>`;
      this.el.btnSfx.classList.toggle('active', next);
      if (next) window.soundEngine.playClick();
    });

    this.el.volSlider.addEventListener('input', (e) => {
      window.soundEngine.init();
      window.soundEngine.setVolume(parseFloat(e.target.value));
    });
  }

  // ==================== INPUTS ====================

  _bindInputs() {
    window.addEventListener('keydown', (e) => {
      if (this.phase !== 'playing') return;
      if (['Space', 'ArrowUp', 'ArrowDown', 'Enter'].includes(e.code)) {
        e.preventDefault();
      }
      if (e.repeat) return;

      const localPlayerId = this.mode === 'online' ? this.mySlot : 1;

      if (e.code === 'Space') {
        if (this.mode === 'local_turn') {
          this._startCharge(this.activeTurn);
        } else {
          this._startCharge(localPlayerId);
        }
      } else if (e.code === 'KeyW') {
        const pid = this.mode === 'local_turn' ? this.activeTurn : localPlayerId;
        this.players[pid].aimUp = true;
      } else if (e.code === 'KeyS') {
        const pid = this.mode === 'local_turn' ? this.activeTurn : localPlayerId;
        this.players[pid].aimDown = true;
      }

      // Player 2 controls in local modes
      if (this.mode === 'local_sim' || this.mode === 'local_turn') {
        if (e.code === 'Enter' || e.code === 'ShiftRight') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this._startCharge(pid);
        } else if (e.code === 'ArrowUp') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this.players[pid].aimUp = true;
        } else if (e.code === 'ArrowDown') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this.players[pid].aimDown = true;
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      const localPlayerId = this.mode === 'online' ? this.mySlot : 1;

      if (e.code === 'Space') {
        const pid = this.mode === 'local_turn' ? this.activeTurn : localPlayerId;
        this._releaseCharge(pid);
      } else if (e.code === 'KeyW') {
        const pid = this.mode === 'local_turn' ? this.activeTurn : localPlayerId;
        this.players[pid].aimUp = false;
      } else if (e.code === 'KeyS') {
        const pid = this.mode === 'local_turn' ? this.activeTurn : localPlayerId;
        this.players[pid].aimDown = false;
      }

      if (this.mode === 'local_sim' || this.mode === 'local_turn') {
        if (e.code === 'Enter' || e.code === 'ShiftRight') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this._releaseCharge(pid);
        } else if (e.code === 'ArrowUp') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this.players[pid].aimUp = false;
        } else if (e.code === 'ArrowDown') {
          const pid = this.mode === 'local_turn' ? this.activeTurn : 2;
          this.players[pid].aimDown = false;
        }
      }
    });

    // Pointer (Mouse / Touch) aiming + charging on canvas (tracked by pointerId for multi-touch)
    let canvasPointerId = null;
    let pointerStartY = 0;
    let pointerBaseAngle = 55;

    const getPointerPlayerId = () => {
      if (this.mode === 'local_turn') return this.activeTurn;
      if (this.mode === 'online') return this.mySlot;
      return 1;
    };

    this.canvas.addEventListener('pointerdown', (e) => {
      if (this.phase !== 'playing' || canvasPointerId !== null) return;
      window.soundEngine.init();
      canvasPointerId = e.pointerId;
      pointerStartY = e.clientY;
      const pid = getPointerPlayerId();
      pointerBaseAngle = this.players[pid].angleDeg;
      this._startCharge(pid);
    });

    window.addEventListener('pointermove', (e) => {
      if (e.pointerId !== canvasPointerId || this.phase !== 'playing') return;
      const pid = getPointerPlayerId();
      const dy = pointerStartY - e.clientY;
      this.players[pid].angleDeg = Math.max(44, Math.min(78, pointerBaseAngle + dy * 0.14));
    });

    const releaseCanvasPointer = (e) => {
      if (e.pointerId !== canvasPointerId) return;
      canvasPointerId = null;
      if (this.phase !== 'playing') return;
      const pid = getPointerPlayerId();
      this._releaseCharge(pid);
    };
    window.addEventListener('pointerup', releaseCanvasPointer);
    window.addEventListener('pointercancel', releaseCanvasPointer);

    // Multi-touch Thumb Buttons (P1 & P2 independent pointerId tracking)
    const bindTouchShoot = (btn, getTargetPid) => {
      let activePid = null;
      let activePointer = null;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        window.soundEngine.init();
        if (this.phase !== 'playing' || activePointer !== null) return;
        activePointer = e.pointerId;
        activePid = getTargetPid();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {}
        btn.classList.add('charging');
        this._startCharge(activePid);
      });
      const finish = (e) => {
        if (e.pointerId !== activePointer) return;
        activePointer = null;
        btn.classList.remove('charging');
        if (this.phase === 'playing' && activePid !== null) {
          this._releaseCharge(activePid);
        }
        activePid = null;
      };
      btn.addEventListener('pointerup', finish);
      btn.addEventListener('pointercancel', finish);
    };

    bindTouchShoot(this.el.btnTouchP1, () => getPointerPlayerId());
    bindTouchShoot(this.el.btnTouchP2, () => 2);

    // Arc nudge touch buttons
    document.querySelectorAll('.arc-btn').forEach((btn) => {
      let arcPointer = null;
      let targetPid = null;
      const dir = btn.dataset.arc;
      const fixedSlot = parseInt(btn.dataset.player, 10);

      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        window.soundEngine.init();
        if (this.phase !== 'playing' || arcPointer !== null) return;
        arcPointer = e.pointerId;
        targetPid = fixedSlot === 1 ? getPointerPlayerId() : 2;
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {}
        if (dir === 'up') this.players[targetPid].aimUp = true;
        else this.players[targetPid].aimDown = true;
      });
      const stopArc = (e) => {
        if (e.pointerId !== arcPointer) return;
        arcPointer = null;
        if (targetPid !== null) {
          this.players[targetPid].aimUp = false;
          this.players[targetPid].aimDown = false;
        }
        targetPid = null;
      };
      btn.addEventListener('pointerup', stopArc);
      btn.addEventListener('pointercancel', stopArc);
    });
  }

  _isTouchLayout() {
    return 'ontouchstart' in window || navigator.maxTouchPoints > 0 || window.innerWidth <= 900;
  }

  _syncTouchDeck() {
    const show = this._isTouchLayout() && (this.phase === 'countdown' || this.phase === 'playing');
    this.el.touchDeck.classList.toggle('hidden', !show);
    if (!show) return;

    const isSim = this.mode === 'local_sim';
    this.el.touchPadP2.classList.toggle('hidden', !isSim);

    if (isSim) {
      this.el.touchP1Label.textContent = 'P1 SHOOT';
      this.el.btnTouchP1.classList.add('p1-shoot');
      this.el.btnTouchP1.classList.remove('p2-shoot');
    } else if (this.mode === 'local_turn') {
      this.el.touchP1Label.textContent = `P${this.activeTurn} SHOOT`;
      this.el.btnTouchP1.classList.toggle('p1-shoot', this.activeTurn === 1);
      this.el.btnTouchP1.classList.toggle('p2-shoot', this.activeTurn === 2);
    } else if (this.mode === 'online') {
      this.el.touchP1Label.textContent = 'HOLD TO SHOOT';
      this.el.btnTouchP1.classList.toggle('p1-shoot', this.mySlot === 1);
      this.el.btnTouchP1.classList.toggle('p2-shoot', this.mySlot === 2);
    } else {
      this.el.touchP1Label.textContent = 'HOLD TO SHOOT';
      this.el.btnTouchP1.classList.add('p1-shoot');
      this.el.btnTouchP1.classList.remove('p2-shoot');
    }
  }

  // ==================== MATCH LIFECYCLE ====================

  startMatch(mode) {
    this.mode = mode;
    this.balls = [];
    this.particles = new ParticleSystem();
    this.net.reset();
    this.screenShake = 0;
    this.buzzerFlash = 0;
    this.crowdExcitement = 0.25;
    window.soundEngine.setClutch(false);

    this.players[1] = this._createPlayer(1, 'PLAYER 1', '#38bdf8', '#0284c7', '01');
    this.players[2] = this._createPlayer(2, 'PLAYER 2', '#fb7185', '#e11d48', '02');

    if (mode === 'cpu') {
      this.players[2].name = 'PRO BOT';
      this.players[2].isCPU = true;
      this.aiTimer = 1.1;
      this.aiCharging = false;
    } else if (mode === 'online') {
      const p1Label = this.onlineNames?.p1 || (this.mySlot === 1 ? 'YOU (P1)' : 'OPPONENT');
      const p2Label = this.onlineNames?.p2 || (this.mySlot === 2 ? 'YOU (P2)' : 'OPPONENT');
      this.players[1].name = this.mySlot === 1 ? `${p1Label} (YOU)` : p1Label;
      this.players[2].name = this.mySlot === 2 ? `${p2Label} (YOU)` : p2Label;
      this.players[1].isRemote = this.mySlot !== 1;
      this.players[2].isRemote = this.mySlot !== 2;
    }

    this.activeTurn = 1;
    this.turnWaitResolve = false;
    this.matchTime = 60;
    this.turnClock = 10;

    this.el.menuOverlay.classList.add('hidden');
    this.el.onlineOverlay.classList.add('hidden');
    this.el.gameoverOverlay.classList.add('hidden');

    this._updateControlsHint();
    this._syncHUD();

    this.phase = 'countdown';
    this.countdownTimer = 2.25;
    this.lastCountdownNum = 4;
    this._syncTouchDeck();
  }

  returnToMenu() {
    this._closeWebSocket();
    this.phase = 'menu';
    this._syncTouchDeck();
    window.soundEngine.setClutch(false);
    this.el.gameoverOverlay.classList.add('hidden');
    this.el.onlineOverlay.classList.add('hidden');
    this.el.menuOverlay.classList.remove('hidden');
  }

  _updateControlsHint() {
    if (this.mode === 'local_sim') {
      this.el.controlsStrip.innerHTML =
        `<span class="hint-p1"><b>P1:</b> Hold <kbd>SPACE</kbd> or <b>Click/Drag</b> · <kbd>W</kbd>/<kbd>S</kbd> arc</span>` +
        `<span class="hint-sep">|</span>` +
        `<span class="hint-p2"><b>P2:</b> Hold <kbd>ENTER</kbd> · <kbd>↑</kbd>/<kbd>↓</kbd> arc</span>`;
    } else if (this.mode === 'local_turn') {
      this.el.controlsStrip.innerHTML =
        `<span><b>TURN DUEL:</b> Hold <b>Click/Touch</b>, <kbd>SPACE</kbd>, or <kbd>ENTER</kbd> to shoot · Drag / <kbd>W</kbd><kbd>S</kbd> / <kbd>↑</kbd><kbd>↓</kbd> for arc</span>`;
    } else {
      this.el.controlsStrip.innerHTML =
        `<span><b>SHOOT:</b> Hold <b>Click/Touch</b> or <kbd>SPACE</kbd> · Drag or <kbd>W</kbd>/<kbd>S</kbd> to adjust arc</span>`;
    }
  }

  // ==================== SHOOTING MECHANICS ====================

  _getShooterPos(playerId) {
    const p = this.players[playerId];
    const spot = SPOTS[p.spotIdx];
    const sameSpot = this.players[1].spotIdx === this.players[2].spotIdx;
    const xOffset = sameSpot ? (playerId === 1 ? -15 : 15) : 0;
    const jumpLift = p.jumpTimer > 0 ? Math.sin(Math.min(1, p.jumpTimer / 0.35) * Math.PI) * 34 : 0;
    return {
      x: spot.x + xOffset,
      y: COURT.floorY - jumpLift,
      releaseX: spot.x + xOffset + 22,
      releaseY: COURT.floorY - 92 - jumpLift,
    };
  }

  _startCharge(playerId) {
    const p = this.players[playerId];
    if (!p || p.isRemote || p.isCPU) return;
    if (this.mode === 'local_turn' && (this.activeTurn !== playerId || this.turnWaitResolve)) return;
    if (p.cooldown > 0 || p.charging) return;

    p.charging = true;
    p.meter = 0.04;
    p.meterDir = 1;
    if (this.mode === 'online' && playerId === this.mySlot) {
      this._sendNet({ type: 'charge_start', spotIdx: p.spotIdx, angleDeg: p.angleDeg });
    }
  }

  _releaseCharge(playerId) {
    const p = this.players[playerId];
    if (!p || !p.charging) return;
    p.charging = false;
    this._fireShot(playerId, p.meter, p.angleDeg, false);
  }

  _fireShot(playerId, meterValue, angleDeg, fromNetwork = false) {
    const p = this.players[playerId];
    const spot = SPOTS[p.spotIdx];
    const pos = this._getShooterPos(playerId);
    const angleRad = (angleDeg * Math.PI) / 180;
    const idealSpeed = solveIdealSpeed(pos.releaseX, pos.releaseY, COURT.hoopX, COURT.hoopY, angleRad);
    const speed = meterToSpeed(meterValue, idealSpeed);

    const vx = Math.cos(angleRad) * speed;
    const vy = -Math.sin(angleRad) * speed;

    const isMoneyBall = (p.attempts + 1) % 5 === 0 || p.spotIdx === 4;
    const onFire = p.streak >= 3;

    p.attempts++;
    p.jumpTimer = 0.38;
    p.cooldown = this.mode === 'local_turn' ? 0.5 : 0.48;

    const ball = new Basketball({
      owner: playerId,
      x: pos.releaseX,
      y: pos.releaseY,
      vx,
      vy,
      color: p.color,
      isMoneyBall,
      onFire,
      spotPoints: spot.pts,
    });
    this.balls.push(ball);

    if (this.mode === 'local_turn') {
      p.shotsTakenInTurnMode++;
      this.turnWaitResolve = true;
    }

    window.soundEngine.playRelease(meterValue);

    if (this.mode === 'online' && !fromNetwork && playerId === this.mySlot) {
      this._sendNet({
        type: 'shot',
        x: pos.releaseX,
        y: pos.releaseY,
        vx,
        vy,
        spotIdx: p.spotIdx,
        isMoneyBall,
        onFire,
        spotPoints: spot.pts,
      });
    }

    this._syncHUD();
  }

  // ==================== UPDATE LOOP ====================

  _loop(now) {
    const dt = Math.min(0.033, Math.max(0.001, (now - this.lastFrame) / 1000));
    this.lastFrame = now;

    this._update(dt);
    this._render();

    requestAnimationFrame((t) => this._loop(t));
  }

  _update(dt) {
    this.crowdWaveTime += dt;
    this.crowdExcitement = Math.max(0.15, this.crowdExcitement - dt * 0.25);
    this.screenShake = Math.max(0, this.screenShake - dt * 26);
    this.buzzerFlash = Math.max(0, this.buzzerFlash - dt * 1.4);

    this.net.update(dt);
    this.particles.update(dt);

    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const num = Math.ceil(this.countdownTimer / 0.65);
      if (num !== this.lastCountdownNum && num >= 1 && num <= 3) {
        this.lastCountdownNum = num;
        window.soundEngine.playCountdown(false);
      }
      if (this.countdownTimer <= 0) {
        this.phase = 'playing';
        window.soundEngine.playCountdown(true);
        this.particles.addPopup(COURT.width / 2, 260, 'SHOOT!', '#facc15', 1.45);
      }
      return;
    }

    if (this.phase !== 'playing') return;

    // Clocks
    if (this.mode === 'local_turn') {
      if (!this.turnWaitResolve) {
        this.turnClock -= dt;
        if (this.turnClock <= 0) {
          this.turnClock = 0;
          const p = this.players[this.activeTurn];
          p.charging = false;
          p.attempts++;
          p.shotsTakenInTurnMode++;
          p.streak = 0;
          this.particles.addPopup(COURT.width / 2, 240, 'SHOT CLOCK VIOLATION!', '#fb7185', 1.0);
          window.soundEngine.playBuzzer();
          this._advanceTurn();
        }
      }
    } else {
      // Timed 60s match (Host controls authoritative clock in online mode)
      if (this.mode !== 'online' || this.mySlot === 1) {
        this.matchTime -= dt;
        if (this.matchTime <= 15 && !window.soundEngine.clutchMode) {
          window.soundEngine.setClutch(true);
        }
        if (this.matchTime <= 0) {
          this.matchTime = 0;
          this._endMatch();
          return;
        }
      }
    }

    // Update players
    for (const pid of [1, 2]) {
      const p = this.players[pid];
      if (p.cooldown > 0) p.cooldown = Math.max(0, p.cooldown - dt);
      if (p.jumpTimer > 0) p.jumpTimer = Math.max(0, p.jumpTimer - dt);

      if (p.aimUp) p.angleDeg = Math.min(78, p.angleDeg + 38 * dt);
      if (p.aimDown) p.angleDeg = Math.max(44, p.angleDeg - 38 * dt);

      if (p.charging) {
        p.meter += p.meterDir * 0.95 * dt;
        if (p.meter >= 1) {
          p.meter = 1;
          p.meterDir = -1;
        } else if (p.meter <= 0.04) {
          p.meter = 0.04;
          p.meterDir = 1;
        }
      }
    }

    // CPU AI Shooter
    if (this.mode === 'cpu') {
      this._updateCPU(dt);
    }

    // Update balls
    const callbacks = {
      onScore: (ball) => this._handleScore(ball),
      onMiss: (ball) => this._handleMiss(ball),
      onRimHit: (ball, intensity, rx, ry) => {
        window.soundEngine.playRimClank(intensity);
        this.particles.emitSparks(rx, ry, '#fb923c', 7, 150);
        this.screenShake = Math.max(this.screenShake, intensity * 5.5);
      },
      onBoardHit: (ball, intensity) => {
        window.soundEngine.playBackboard(intensity);
        this.particles.emitSparks(COURT.boardX, ball.y, '#e2e8f0', 5, 110);
      },
      onFloorBounce: (ball, intensity) => {
        window.soundEngine.playBounce(intensity);
      },
    };

    for (let i = this.balls.length - 1; i >= 0; i--) {
      const b = this.balls[i];
      b.update(dt, this.net, this.particles, callbacks);
      if (b.fade <= 0) {
        this.balls.splice(i, 1);
      }
    }

    this._syncHUD();
  }

  _updateCPU(dt) {
    const cpu = this.players[2];
    if (cpu.cooldown > 0) return;

    if (!this.aiCharging) {
      this.aiTimer -= dt;
      if (this.aiTimer <= 0) {
        this.aiCharging = true;
        cpu.charging = true;
        cpu.meter = 0.05;
        cpu.meterDir = 1;
        // Adaptive skill: competitive but beatable
        const diff = this.players[1].score - cpu.score;
        const jitter = diff > 6 ? 0.045 : 0.085;
        this.aiTargetMeter = SWEET_SPOT + (Math.random() - 0.5) * jitter;
        cpu.angleDeg = SPOTS[cpu.spotIdx].defaultAngle + (Math.random() - 0.5) * 4;
      }
    } else if (cpu.meter >= this.aiTargetMeter) {
      this.aiCharging = false;
      cpu.charging = false;
      this._fireShot(2, cpu.meter, cpu.angleDeg, false);
      this.aiTimer = 0.75 + Math.random() * 0.65;
    }
  }

  _handleScore(ball) {
    const p = this.players[ball.owner];
    // In online mode, only update authoritative score for our own ball (opponent sends score_sync)
    const isAuthoritative = this.mode !== 'online' || ball.owner === this.mySlot;

    const cleanSwish = !ball.touchedRim && !ball.touchedBoard;
    const bankShot = ball.touchedBoard && !ball.touchedRim;

    if (isAuthoritative) {
      p.makes++;
      p.streak++;
      let pts = ball.spotPoints;
      if (cleanSwish) pts += 1;
      if (ball.isMoneyBall) pts += 2;
      if (p.streak >= 3) pts += 1; // On fire bonus

      p.score += pts;

      // Advance spot
      let rackClear = false;
      p.spotIdx++;
      if (p.spotIdx >= SPOTS.length) {
        p.spotIdx = 0;
        p.score += 5;
        rackClear = true;
      }
      p.angleDeg = SPOTS[p.spotIdx].defaultAngle;

      if (this.mode === 'online') {
        this._sendNet({
          type: 'score_sync',
          score: p.score,
          makes: p.makes,
          attempts: p.attempts,
          streak: p.streak,
          spotIdx: p.spotIdx,
        });
      }

      // Callouts
      const labelParts = [];
      if (cleanSwish) labelParts.push('SWISH!');
      else if (bankShot) labelParts.push('BANK!');
      else labelParts.push('BUCKET!');
      if (ball.isMoneyBall) labelParts.push('MONEY');
      labelParts.push(`+${pts}`);

      this.particles.addPopup(
        COURT.hoopX - 10,
        COURT.hoopY - 48,
        labelParts.join(' '),
        cleanSwish ? '#34d399' : '#facc15',
        cleanSwish ? 1.18 : 1.0
      );

      if (rackClear) {
        this.particles.addPopup(COURT.hoopX - 20, COURT.hoopY - 88, 'RACK CLEAR +5!', '#38bdf8', 1.25);
      }
      if (p.streak === 3) {
        window.soundEngine.playOnFire();
        this.particles.addPopup(this._getShooterPos(p.id).x, 380, `${p.name} ON FIRE!`, '#fb923c', 1.2);
      }
    } else {
      // Remote ball visual celebration
      this.particles.addPopup(COURT.hoopX - 10, COURT.hoopY - 48, cleanSwish ? 'SWISH!' : 'SCORE!', p.color, 1.0);
    }

    window.soundEngine.playSwish(cleanSwish, ball.spotPoints >= 3);
    if (ball.spotPoints >= 3 || cleanSwish) {
      window.soundEngine.playCrowdCheer(ball.spotPoints >= 3 && cleanSwish);
    }
    this.crowdExcitement = Math.min(1, this.crowdExcitement + 0.55);
    this.particles.emitSparks(COURT.hoopX, COURT.hoopY + 12, p.color, 16, 210);

    if (this.mode === 'local_turn' && this.turnWaitResolve) {
      this._advanceTurn();
    }
  }

  _handleMiss(ball) {
    const p = this.players[ball.owner];
    if (this.mode !== 'online' || ball.owner === this.mySlot) {
      p.streak = 0;
      if (this.mode === 'online') {
        this._sendNet({
          type: 'score_sync',
          score: p.score,
          makes: p.makes,
          attempts: p.attempts,
          streak: 0,
          spotIdx: p.spotIdx,
        });
      }
      if (!ball.touchedRim && !ball.touchedBoard) {
        this.particles.addPopup(ball.x, COURT.floorY - 60, 'AIRBALL', '#94a3b8', 0.85);
      }
    }

    if (this.mode === 'local_turn' && this.turnWaitResolve) {
      this._advanceTurn();
    }
  }

  _advanceTurn() {
    this.turnWaitResolve = false;
    const p1Done = this.players[1].shotsTakenInTurnMode >= this.roundsTotal;
    const p2Done = this.players[2].shotsTakenInTurnMode >= this.roundsTotal;
    if (p1Done && p2Done) {
      this._endMatch();
      return;
    }
    this.activeTurn = this.activeTurn === 1 ? 2 : 1;
    this.turnClock = 10;
  }

  _endMatch() {
    this.phase = 'gameover';
    this.buzzerFlash = 1;
    window.soundEngine.setClutch(false);
    window.soundEngine.playBuzzer();
    window.soundEngine.playCrowdCheer(true);
    this.particles.emitConfetti(85);

    if (this.mode === 'online' && this.mySlot === 1) {
      this._sendNet({
        type: 'match_over',
        p1Score: this.players[1].score,
        p2Score: this.players[2].score,
      });
    }

    this._showGameOver();
  }

  _showGameOver() {
    const p1 = this.players[1];
    const p2 = this.players[2];

    if (p1.score > p2.score) {
      this.el.winnerTitle.textContent = `${p1.name} WINS!`;
      this.el.winnerTitle.style.color = p1.color;
    } else if (p2.score > p1.score) {
      this.el.winnerTitle.textContent = `${p2.name} WINS!`;
      this.el.winnerTitle.style.color = p2.color;
    } else {
      this.el.winnerTitle.textContent = 'TIE GAME — OVERTIME DRAW!';
      this.el.winnerTitle.style.color = '#facc15';
    }

    this.el.winnerKicker.textContent = 'FINAL BUZZER';
    this.el.finalP1Label.textContent = p1.name;
    this.el.finalP2Label.textContent = p2.name;
    this.el.finalP1Score.textContent = p1.score;
    this.el.finalP2Score.textContent = p2.score;
    const pct1 = p1.attempts ? Math.round((p1.makes / p1.attempts) * 100) : 0;
    const pct2 = p2.attempts ? Math.round((p2.makes / p2.attempts) * 100) : 0;
    this.el.finalP1Pct.textContent = `${p1.makes}/${p1.attempts} (${pct1}%)`;
    this.el.finalP2Pct.textContent = `${p2.makes}/${p2.attempts} (${pct2}%)`;

    this.el.gameoverOverlay.classList.remove('hidden');
    this._syncTouchDeck();
  }

  _syncHUD() {
    const p1 = this.players[1];
    const p2 = this.players[2];

    this.el.p1Name.textContent = p1.name;
    this.el.p2Name.textContent = p2.name;
    this.el.p1Score.textContent = p1.score;
    this.el.p2Score.textContent = p2.score;
    this.el.p1Stats.textContent = `${p1.makes}/${p1.attempts} · ${SPOTS[p1.spotIdx].name}`;
    this.el.p2Stats.textContent = `${p2.makes}/${p2.attempts} · ${SPOTS[p2.spotIdx].name}`;

    this.el.p1Streak.textContent = `🔥 ${p1.streak}`;
    this.el.p1Streak.classList.toggle('hidden', p1.streak < 2);
    this.el.p2Streak.textContent = `🔥 ${p2.streak}`;
    this.el.p2Streak.classList.toggle('hidden', p2.streak < 2);

    if (this.mode === 'local_turn') {
      this.el.modeTag.textContent = 'TURN SHOOTOUT';
      this.el.clock.textContent = `${Math.ceil(this.turnClock)}s`;
      this.el.clock.classList.toggle('clutch', this.turnClock <= 3);
      const curRound = Math.min(this.roundsTotal, this.players[this.activeTurn].shotsTakenInTurnMode + 1);
      this.el.turnIndicator.textContent = `P${this.activeTurn} TURN · SHOT ${curRound}/${this.roundsTotal}`;
      this.el.p1Card.classList.toggle('active-turn', this.activeTurn === 1);
      this.el.p2Card.classList.toggle('active-turn', this.activeTurn === 2);
      if (this.el.touchDeck && !this.el.touchDeck.classList.contains('hidden')) {
        this.el.touchP1Label.textContent = `P${this.activeTurn} SHOOT`;
        this.el.btnTouchP1.classList.toggle('p1-shoot', this.activeTurn === 1);
        this.el.btnTouchP1.classList.toggle('p2-shoot', this.activeTurn === 2);
      }
    } else {
      const modeNames = {
        local_sim: '1v1 SIMULTANEOUS',
        cpu: '1v1 VS PRO BOT',
        online: `ONLINE ROOM ${this.roomCode}`,
      };
      this.el.modeTag.textContent = modeNames[this.mode] || '1v1 SHOOTOUT';
      const sec = Math.max(0, Math.ceil(this.matchTime));
      const m = Math.floor(sec / 60);
      const s = sec % 60;
      this.el.clock.textContent = `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
      this.el.clock.classList.toggle('clutch', sec <= 15);
      this.el.turnIndicator.textContent = sec <= 15 ? 'CLUTCH TIME!' : 'LIVE SHOOTOUT';
      this.el.p1Card.classList.remove('active-turn');
      this.el.p2Card.classList.remove('active-turn');
    }

    if (this.el.netBadge) {
      const showNet = this.mode === 'online' && (this.phase === 'countdown' || this.phase === 'playing');
      this.el.netBadge.classList.toggle('hidden', !showNet);
      if (showNet) {
        const isP2P = this.rtcChannel && this.rtcChannel.readyState === 'open';
        this.el.netBadge.classList.toggle('p2p', isP2P);
        const pingTxt = this.rttMs > 0 ? ` ${Math.round(this.rttMs)}ms` : '';
        this.el.netBadge.textContent = `${isP2P ? 'P2P' : 'WS'}${pingTxt}`;
      }
    }
  }

  // ==================== WEBSOCKET + WEBRTC P2P ONLINE ====================

  async _fetchServerInfo() {
    try {
      const res = await fetch('/api/info');
      if (res.ok) this.serverInfo = await res.json();
    } catch {}
  }

  _buildInviteLink(code) {
    const host = window.location.hostname;
    const isLocalHost = host === 'localhost' || host === '127.0.0.1';
    if (isLocalHost && this.serverInfo && this.serverInfo.lanIp && this.serverInfo.lanIp !== '127.0.0.1') {
      return `http://${this.serverInfo.lanIp}:${this.serverInfo.port}/?room=${code}`;
    }
    return `${window.location.origin}/?room=${code}`;
  }

  _connectWebSocket(autoJoinCode = '', retryCount = 0) {
    this._closeWebSocket();
    this.el.roomWaitingBox.classList.add('hidden');
    if (window.location.protocol === 'file:') {
      this.el.onlineStatus.textContent =
        'Run "python3 server.py" in this folder and open http://localhost:8765 for Online 1v1.';
      return;
    }

    this._fetchServerInfo();

    const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
    const url = `${proto}//${window.location.host}/ws`;
    this.el.onlineStatus.textContent = autoJoinCode
      ? `Joining room ${autoJoinCode}...`
      : 'Connecting to arena server...';

    let opened = false;
    try {
      this.ws = new WebSocket(url);
    } catch {
      this.el.onlineStatus.textContent = 'Could not connect. Start server with python3 server.py.';
      return;
    }

    this.ws.onopen = () => {
      opened = true;
      if (autoJoinCode) {
        const nick = this.el.playerNameInput ? this.el.playerNameInput.value.trim() : '';
        this._sendWS({ type: 'join_room', code: autoJoinCode, name: nick });
      } else {
        this.el.onlineStatus.textContent = 'Connected! Create a room, join with a code, or Quick Match.';
      }
      this._startPingLoop();
    };

    this.ws.onerror = () => {
      if (!opened && retryCount < 5) {
        this.el.onlineStatus.textContent = `Waking up server... retrying (${retryCount + 1}/5)`;
      } else if (!opened) {
        this.el.onlineStatus.textContent = 'Server offline. Start server with: python3 server.py';
      }
    };

    this.ws.onclose = () => {
      this._stopPingLoop();
      if (!opened && retryCount < 5 && !this.el.onlineOverlay.classList.contains('hidden')) {
        this.wsRetryTimer = setTimeout(() => {
          this._connectWebSocket(autoJoinCode, retryCount + 1);
        }, 2500);
        return;
      }
      if (this.mode === 'online' && this.phase === 'playing') {
        this.particles.addPopup(COURT.width / 2, 240, 'OPPONENT DISCONNECTED', '#fb7185', 1.1);
      }
    };

    this.ws.onmessage = (evt) => {
      let msg;
      try {
        msg = JSON.parse(evt.data);
      } catch {
        return;
      }
      this._handleNetMessage(msg);
    };
  }

  _startPingLoop() {
    this._stopPingLoop();
    const sendPing = () => {
      this._sendNet({ type: 'ping', t: performance.now() });
    };
    sendPing();
    this.pingInterval = setInterval(sendPing, 2000);
    // Keep WebSocket alive across cloud proxies even while P2P DataChannel carries match packets
    this.wsKeepaliveInterval = setInterval(() => {
      this._sendWS({ type: 'ping', t: 0 });
    }, 15000);
  }

  _stopPingLoop() {
    if (this.pingInterval) {
      clearInterval(this.pingInterval);
      this.pingInterval = null;
    }
    if (this.wsKeepaliveInterval) {
      clearInterval(this.wsKeepaliveInterval);
      this.wsKeepaliveInterval = null;
    }
    if (this.wsRetryTimer) {
      clearTimeout(this.wsRetryTimer);
      this.wsRetryTimer = null;
    }
  }

  _initWebRTC(isInitiator) {
    this._cleanupRTC();
    if (!window.RTCPeerConnection) return;
    try {
      this.rtcPeer = new RTCPeerConnection({
        iceServers: [{ urls: 'stun:stun.l.google.com:19302' }],
      });
      this.rtcPeer.onicecandidate = (e) => {
        if (e.candidate) {
          this._sendWS({ type: 'rtc_ice', candidate: e.candidate });
        }
      };

      const setupChannel = (ch) => {
        this.rtcChannel = ch;
        ch.onopen = () => {
          this._sendNet({ type: 'ping', t: performance.now() });
          this._syncHUD();
        };
        ch.onclose = () => {
          if (this.rtcChannel === ch) {
            this.rtcChannel = null;
            this._syncHUD();
          }
        };
        ch.onmessage = (e) => {
          try {
            const msg = JSON.parse(e.data);
            if (msg.type === 'ping') {
              ch.send(JSON.stringify({ type: 'pong', t: msg.t }));
            } else {
              this._handleNetMessage(msg);
            }
          } catch {}
        };
      };

      if (isInitiator) {
        const ch = this.rtcPeer.createDataChannel('hoops', { ordered: true });
        setupChannel(ch);
        this.rtcPeer
          .createOffer()
          .then((offer) => this.rtcPeer.setLocalDescription(offer))
          .then(() => {
            this._sendWS({ type: 'rtc_offer', sdp: this.rtcPeer.localDescription });
          })
          .catch(() => {});
      } else {
        this.rtcPeer.ondatachannel = (e) => setupChannel(e.channel);
      }
    } catch {
      this._cleanupRTC();
    }
  }

  _cleanupRTC() {
    if (this.rtcChannel) {
      try {
        this.rtcChannel.close();
      } catch {}
      this.rtcChannel = null;
    }
    if (this.rtcPeer) {
      try {
        this.rtcPeer.close();
      } catch {}
      this.rtcPeer = null;
    }
  }

  _handleNetMessage(msg) {
    if (msg.type === 'pong') {
      if (msg.t) {
        const sample = Math.max(1, performance.now() - msg.t);
        this.rttMs = this.rttMs ? this.rttMs * 0.6 + sample * 0.4 : sample;
      }
      return;
    }

    if (msg.type === 'room_created') {
      this.roomCode = msg.code;
      this.mySlot = msg.slot;
      this.el.displayRoomCode.textContent = msg.code;
      this.el.inviteLinkInput.value = this._buildInviteLink(msg.code);
      this.el.roomWaitingBox.classList.remove('hidden');
      this.el.onlineStatus.textContent = 'Waiting for Player 2 to join...';
    } else if (msg.type === 'waiting_quick') {
      this.el.onlineStatus.textContent = 'Searching for another player in Quick Match...';
    } else if (msg.type === 'error') {
      this.el.onlineStatus.textContent = msg.message || 'Room error.';
    } else if (msg.type === 'match_start') {
      this.roomCode = msg.code;
      this.mySlot = msg.slot;
      this.onlineNames = { p1: msg.p1Name, p2: msg.p2Name };
      this.startMatch('online');
      this._initWebRTC(this.mySlot === 1);
    } else if (msg.type === 'rtc_offer' && this.rtcPeer) {
      this.rtcPeer
        .setRemoteDescription(new RTCSessionDescription(msg.sdp))
        .then(() => this.rtcPeer.createAnswer())
        .then((ans) => this.rtcPeer.setLocalDescription(ans))
        .then(() => {
          this._sendWS({ type: 'rtc_answer', sdp: this.rtcPeer.localDescription });
        })
        .catch(() => {});
    } else if (msg.type === 'rtc_answer' && this.rtcPeer) {
      this.rtcPeer.setRemoteDescription(new RTCSessionDescription(msg.sdp)).catch(() => {});
    } else if (msg.type === 'rtc_ice' && this.rtcPeer && msg.candidate) {
      this.rtcPeer.addIceCandidate(new RTCIceCandidate(msg.candidate)).catch(() => {});
    } else if (msg.type === 'charge_start') {
      const oppSlot = this.mySlot === 1 ? 2 : 1;
      const opp = this.players[oppSlot];
      opp.spotIdx = msg.spotIdx;
      opp.angleDeg = msg.angleDeg;
      opp.charging = true;
      opp.meter = 0.04;
      opp.meterDir = 1;
    } else if (msg.type === 'shot') {
      const oppSlot = this.mySlot === 1 ? 2 : 1;
      const opp = this.players[oppSlot];
      opp.charging = false;
      opp.spotIdx = msg.spotIdx;
      opp.jumpTimer = 0.38;
      opp.attempts++;
      const ball = new Basketball({
        owner: oppSlot,
        x: msg.x,
        y: msg.y,
        vx: msg.vx,
        vy: msg.vy,
        color: opp.color,
        isMoneyBall: msg.isMoneyBall,
        onFire: msg.onFire,
        spotPoints: msg.spotPoints,
      });
      // Latency compensation: fast-forward incoming ball by estimated one-way transit time
      const oneWaySec = Math.min(0.22, (this.rttMs || 14) / 2000);
      let rem = oneWaySec;
      while (rem > 0) {
        const step = Math.min(0.012, rem);
        ball.update(step, this.net, this.particles, {});
        rem -= step;
      }
      this.balls.push(ball);
      window.soundEngine.playRelease(0.74);
    } else if (msg.type === 'score_sync') {
      const oppSlot = this.mySlot === 1 ? 2 : 1;
      const opp = this.players[oppSlot];
      opp.score = msg.score;
      opp.makes = msg.makes;
      opp.attempts = msg.attempts;
      opp.streak = msg.streak;
      opp.spotIdx = msg.spotIdx;
    } else if (msg.type === 'clock_sync' && this.mySlot === 2) {
      if (Math.abs(this.matchTime - msg.matchTime) > 0.25) {
        this.matchTime = msg.matchTime;
      }
    } else if (msg.type === 'match_over' && this.mySlot === 2) {
      this.players[1].score = msg.p1Score;
      this.players[2].score = msg.p2Score;
      this._endMatch();
    } else if (msg.type === 'rematch_ready') {
      this.el.winnerKicker.textContent = 'OPPONENT WANTS A REMATCH!';
    } else if (msg.type === 'peer_left') {
      if (this.mode === 'online' && this.phase === 'playing') {
        this.particles.addPopup(COURT.width / 2, 240, 'OPPONENT LEFT', '#fb7185', 1.1);
      }
      this._cleanupRTC();
    }
  }

  _sendNet(payload) {
    if (this.rtcChannel && this.rtcChannel.readyState === 'open') {
      try {
        this.rtcChannel.send(JSON.stringify(payload));
        return;
      } catch {}
    }
    this._sendWS(payload);
  }

  _sendWS(payload) {
    if (this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  _closeWebSocket() {
    this._stopPingLoop();
    this._cleanupRTC();
    if (this.ws) {
      this.ws.close();
      this.ws = null;
    }
  }

  // ==================== RENDERING ====================

  _render() {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    ctx.clearRect(0, 0, cw, ch);

    // Letterbox-fit 1200x675 court cleanly inside canvas
    const scale = Math.min(cw / COURT.width, ch / COURT.height);
    const offsetX = (cw - COURT.width * scale) / 2;
    const offsetY = (ch - COURT.height * scale) / 2;

    ctx.save();
    ctx.translate(offsetX, offsetY);
    ctx.scale(scale, scale);

    // Camera micro-shake
    if (this.screenShake > 0) {
      ctx.translate(
        (Math.random() - 0.5) * this.screenShake,
        (Math.random() - 0.5) * this.screenShake
      );
    }

    this._drawArenaBackdrop(ctx);
    this._drawCourtFloor(ctx);
    this._drawSpotMarkers(ctx);

    // Draw shooters
    this._drawShooter(ctx, 1);
    this._drawShooter(ctx, 2);

    // Draw trajectory & power meter for local human players
    for (const pid of [1, 2]) {
      const p = this.players[pid];
      if (p.charging && !p.isRemote && !p.isCPU) {
        this._drawTrajectoryPreview(ctx, pid);
        this._drawShotMeter(ctx, pid);
      }
    }

    // Backboard + Back half of rim
    this._drawHoopBack(ctx);

    // Balls
    for (const ball of this.balls) {
      ball.draw(ctx);
    }

    // Spring net + Front half of rim
    this.net.draw(ctx);
    this._drawHoopFront(ctx);

    // Particles & Floating Popups
    this.particles.draw(ctx);

    // Countdown overlay inside canvas
    if (this.phase === 'countdown') {
      const num = Math.max(1, Math.ceil(this.countdownTimer / 0.65));
      ctx.save();
      ctx.font = '900 110px "Outfit", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = 'rgba(250, 204, 21, 0.95)';
      ctx.strokeStyle = 'rgba(6, 9, 18, 0.9)';
      ctx.lineWidth = 10;
      ctx.strokeText(String(num), COURT.width / 2, COURT.height / 2 - 30);
      ctx.fillText(String(num), COURT.width / 2, COURT.height / 2 - 30);
      ctx.restore();
    }

    ctx.restore();

    // Sync online clock every ~0.5s from host
    if (this.mode === 'online' && this.phase === 'playing' && this.mySlot === 1) {
      if (Math.floor(this.matchTime * 2) !== this._lastClockSent) {
        this._lastClockSent = Math.floor(this.matchTime * 2);
        this._sendNet({ type: 'clock_sync', matchTime: this.matchTime });
      }
    }
  }

  _drawArenaBackdrop(ctx) {
    // Deep stadium sky gradient
    const sky = ctx.createLinearGradient(0, 0, 0, COURT.floorY);
    sky.addColorStop(0, '#070b18');
    sky.addColorStop(0.55, '#0f1830');
    sky.addColorStop(1, '#182442');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, COURT.width, COURT.floorY);

    // Overhead volumetric spotlight cones
    const beamX = [260, 610, 960];
    beamX.forEach((bx, idx) => {
      const grad = ctx.createLinearGradient(bx, 0, bx, COURT.floorY);
      grad.addColorStop(0, idx === 2 ? 'rgba(250, 204, 21, 0.14)' : 'rgba(148, 197, 255, 0.08)');
      grad.addColorStop(1, 'rgba(148, 197, 255, 0)');
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.moveTo(bx - 30, 0);
      ctx.lineTo(bx + 30, 0);
      ctx.lineTo(bx + 180, COURT.floorY);
      ctx.lineTo(bx - 180, COURT.floorY);
      ctx.closePath();
      ctx.fill();
    });

    // Stadium tiers
    ctx.fillStyle = '#0c1324';
    ctx.fillRect(0, 145, COURT.width, 165);

    // LED Ribbon Banner
    ctx.fillStyle = '#090e1c';
    ctx.fillRect(0, 286, COURT.width, 32);
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.35)';
    ctx.lineWidth = 1.5;
    ctx.strokeRect(0, 286, COURT.width, 32);

    ctx.save();
    ctx.font = '800 13px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = 'rgba(250, 204, 21, 0.78)';
    ctx.textAlign = 'center';
    const bannerText = 'HOOPS DUEL ARENA   •   CLEAN SWISH +1   •   ON FIRE x3 STREAK   •   MONEY BALL +2';
    ctx.fillText(bannerText, COURT.width / 2, 307);
    ctx.restore();

    // Animated crowd silhouettes
    for (const person of this.crowd) {
      const bounce =
        Math.sin(this.crowdWaveTime * (4 + this.crowdExcitement * 7) + person.phase) *
        (1.5 + this.crowdExcitement * 8);
      const y = person.y - Math.max(0, bounce);
      ctx.save();
      ctx.translate(person.x, y);
      ctx.scale(person.scale, person.scale);
      ctx.fillStyle = person.color;
      // Shoulders
      ctx.beginPath();
      ctx.roundRect(-12, 0, 24, 26, 8);
      ctx.fill();
      // Head
      ctx.beginPath();
      ctx.arc(0, -8, 7, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // Lower arena wall / padding
    ctx.fillStyle = '#131d36';
    ctx.fillRect(0, 318, COURT.width, COURT.floorY - 318);
  }

  _drawCourtFloor(ctx) {
    const floorH = COURT.height - COURT.floorY;

    // Hardwood base planks
    const plankH = floorH / this.woodPlanks.length;
    this.woodPlanks.forEach((plank, idx) => {
      ctx.fillStyle = plank.tone;
      ctx.fillRect(0, COURT.floorY + idx * plankH, COURT.width, plankH + 1);
      ctx.strokeStyle = 'rgba(65, 32, 10, 0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(0, COURT.floorY + idx * plankH);
      ctx.lineTo(COURT.width, COURT.floorY + idx * plankH);
      ctx.stroke();
    });

    // Glossy arena light sheen across floor
    const sheen = ctx.createLinearGradient(0, COURT.floorY, 0, COURT.height);
    sheen.addColorStop(0, 'rgba(255, 235, 195, 0.22)');
    sheen.addColorStop(0.5, 'rgba(255, 220, 175, 0.06)');
    sheen.addColorStop(1, 'rgba(25, 12, 4, 0.35)');
    ctx.fillStyle = sheen;
    ctx.fillRect(0, COURT.floorY, COURT.width, floorH);

    // Paint / Key area on right side of floor
    ctx.fillStyle = 'rgba(14, 116, 144, 0.34)';
    ctx.fillRect(620, COURT.floorY, 455, 58);

    // Court lines (crisp white paint)
    ctx.strokeStyle = 'rgba(248, 250, 252, 0.72)';
    ctx.lineWidth = 3;
    ctx.beginPath();
    // Baseline & sideline edge
    ctx.moveTo(60, COURT.floorY + 2);
    ctx.lineTo(1110, COURT.floorY + 2);
    // 3-point arc marker on floor
    ctx.moveTo(350, COURT.floorY + 2);
    ctx.lineTo(350, COURT.floorY + 28);
    // Free throw tick
    ctx.moveTo(565, COURT.floorY + 2);
    ctx.lineTo(565, COURT.floorY + 22);
    ctx.stroke();
  }

  _drawSpotMarkers(ctx) {
    SPOTS.forEach((spot, idx) => {
      const isP1Here = this.players[1].spotIdx === idx;
      const isP2Here = this.players[2].spotIdx === idx;

      ctx.save();
      ctx.beginPath();
      ctx.ellipse(spot.x, COURT.floorY + 12, 26, 7, 0, 0, Math.PI * 2);
      ctx.fillStyle =
        isP1Here && isP2Here
          ? 'rgba(250, 204, 21, 0.45)'
          : isP1Here
            ? 'rgba(56, 189, 248, 0.45)'
            : isP2Here
              ? 'rgba(251, 113, 133, 0.45)'
              : 'rgba(255, 255, 255, 0.14)';
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = isP1Here ? '#38bdf8' : isP2Here ? '#fb7185' : 'rgba(255,255,255,0.28)';
      ctx.stroke();

      ctx.font = '800 10px "Outfit", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.fillStyle = 'rgba(248, 250, 252, 0.8)';
      ctx.fillText(`${spot.pts}PT`, spot.x, COURT.floorY + 34);
      ctx.restore();
    });
  }

  _drawShooter(ctx, playerId) {
    const p = this.players[playerId];
    const pos = this._getShooterPos(playerId);
    const squat = p.charging ? Math.min(1, p.meter * 1.1) * 10 : 0;
    const isFlick = p.jumpTimer > 0.15;

    ctx.save();
    ctx.translate(pos.x, pos.y);

    // Shadow on floor
    ctx.fillStyle = 'rgba(0, 0, 0, 0.35)';
    ctx.beginPath();
    ctx.ellipse(0, COURT.floorY - pos.y + 8, 22, 6, 0, 0, Math.PI * 2);
    ctx.fill();

    // ON FIRE aura
    if (p.streak >= 3) {
      const glow = ctx.createRadialGradient(0, -48, 8, 0, -48, 56);
      glow.addColorStop(0, 'rgba(251, 146, 60, 0.42)');
      glow.addColorStop(1, 'rgba(251, 146, 60, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, -48, 56, 0, Math.PI * 2);
      ctx.fill();
    }

    // Legs
    ctx.strokeStyle = '#1e293b';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(-8, -32 + squat);
    ctx.lineTo(-11 - squat * 0.3, -2);
    ctx.moveTo(8, -32 + squat);
    ctx.lineTo(12 + squat * 0.3, -2);
    ctx.stroke();

    // Sneakers
    ctx.fillStyle = p.color;
    ctx.fillRect(-17 - squat * 0.3, -5, 13, 6);
    ctx.fillRect(6 + squat * 0.3, -5, 13, 6);

    // Shorts
    ctx.fillStyle = p.darkColor;
    ctx.beginPath();
    ctx.roundRect(-14, -44 + squat, 28, 18, 4);
    ctx.fill();

    // Jersey torso
    ctx.fillStyle = p.color;
    ctx.beginPath();
    ctx.roundRect(-13, -76 + squat, 26, 34, 6);
    ctx.fill();

    // Jersey number
    ctx.fillStyle = '#09111f';
    ctx.font = '900 13px "Outfit", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(p.jersey, 0, -54 + squat);

    // Head + Headband
    ctx.fillStyle = '#e2a97c';
    ctx.beginPath();
    ctx.arc(0, -90 + squat, 11.5, 0, Math.PI * 2);
    ctx.fill();

    ctx.fillStyle = p.color;
    ctx.fillRect(-11.5, -96 + squat, 23, 5);

    // Shooting Arm
    ctx.strokeStyle = '#e2a97c';
    ctx.lineWidth = 7;
    ctx.beginPath();
    ctx.moveTo(6, -70 + squat);
    if (isFlick) {
      ctx.lineTo(22, -106 + squat);
    } else if (p.charging) {
      ctx.lineTo(20, -92 + squat);
    } else {
      ctx.lineTo(18, -68 + squat);
    }
    ctx.stroke();

    // Ball in hands when not cooling down
    if (p.cooldown <= 0.1) {
      const bx = p.charging ? 22 : 20;
      const by = (p.charging ? -96 : -70) + squat;
      ctx.beginPath();
      ctx.arc(bx, by, 12, 0, Math.PI * 2);
      ctx.fillStyle = '#ea580c';
      ctx.fill();
      ctx.lineWidth = 1.6;
      ctx.strokeStyle = p.color;
      ctx.stroke();
    }

    // Player tag pill above head
    ctx.font = '800 11px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = p.color;
    ctx.fillText(`P${p.id}`, 0, -110 + squat);

    ctx.restore();
  }

  _drawTrajectoryPreview(ctx, playerId) {
    const p = this.players[playerId];
    const pos = this._getShooterPos(playerId);
    const angleRad = (p.angleDeg * Math.PI) / 180;
    const ideal = solveIdealSpeed(pos.releaseX, pos.releaseY, COURT.hoopX, COURT.hoopY, angleRad);
    const speed = meterToSpeed(p.meter, ideal);

    const vx = Math.cos(angleRad) * speed;
    const vy = -Math.sin(angleRad) * speed;

    ctx.save();
    for (let i = 1; i <= 13; i++) {
      const t = i * 0.042;
      const px = pos.releaseX + vx * t;
      const py = pos.releaseY + vy * t + 0.5 * COURT.gravity * t * t;
      const alpha = (1 - i / 14) * 0.78;
      ctx.fillStyle = p.color;
      ctx.globalAlpha = alpha;
      ctx.beginPath();
      ctx.arc(px, py, 3.6 - i * 0.15, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();
  }

  _drawShotMeter(ctx, playerId) {
    const p = this.players[playerId];
    const pos = this._getShooterPos(playerId);
    const mx = pos.x - 42;
    const my = pos.y - 68;
    const radius = 38;
    const startAng = Math.PI * 0.72;
    const endAng = Math.PI * 1.48;
    const span = endAng - startAng;

    ctx.save();
    // Background arc
    ctx.lineCap = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(15, 23, 42, 0.85)';
    ctx.beginPath();
    ctx.arc(mx, my, radius, startAng, endAng);
    ctx.stroke();

    // Sweet spot zone (0.69 to 0.79)
    ctx.strokeStyle = '#34d399';
    ctx.lineWidth = 10;
    ctx.beginPath();
    ctx.arc(mx, my, radius, startAng + span * 0.69, startAng + span * 0.79);
    ctx.stroke();

    // Current fill
    const inSweet = p.meter >= 0.69 && p.meter <= 0.79;
    ctx.strokeStyle = inSweet ? '#facc15' : p.color;
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.arc(mx, my, radius, startAng, startAng + span * p.meter);
    ctx.stroke();

    // Indicator dot
    const curAng = startAng + span * p.meter;
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(mx + Math.cos(curAng) * radius, my + Math.sin(curAng) * radius, 4.5, 0, Math.PI * 2);
    ctx.fill();

    // Angle badge
    ctx.font = '800 11px "Outfit", system-ui, sans-serif';
    ctx.fillStyle = '#e2e8f0';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(p.angleDeg)}°`, mx - 8, my + 24);
    ctx.restore();
  }

  _drawHoopBack(ctx) {
    // Stanchion pole + padded support
    ctx.save();
    ctx.fillStyle = '#1e293b';
    ctx.fillRect(1090, 210, 24, COURT.floorY - 210);
    // Padding
    ctx.fillStyle = '#0f172a';
    ctx.beginPath();
    ctx.roundRect(1082, 340, 40, COURT.floorY - 340, 8);
    ctx.fill();
    // Support arm to backboard
    ctx.fillStyle = '#334155';
    ctx.fillRect(1048, 198, 50, 18);

    // Backboard (translucent glass)
    ctx.fillStyle = 'rgba(226, 232, 240, 0.2)';
    ctx.fillRect(COURT.boardX, COURT.boardTop, 10, COURT.boardBottom - COURT.boardTop);
    ctx.strokeStyle = this.buzzerFlash > 0 ? '#ef4444' : '#f8fafc';
    ctx.lineWidth = this.buzzerFlash > 0 ? 4 : 3;
    ctx.strokeRect(COURT.boardX, COURT.boardTop, 10, COURT.boardBottom - COURT.boardTop);

    // Shooter's square glow
    ctx.fillStyle = 'rgba(255, 255, 255, 0.5)';
    ctx.fillRect(COURT.boardX - 2, 202, 4, 38);

    // Rim bracket
    ctx.fillStyle = '#ea580c';
    ctx.fillRect(COURT.hoopX + COURT.rimRadius, COURT.hoopY - 3, COURT.boardX - (COURT.hoopX + COURT.rimRadius), 7);

    // Back half of orange rim
    ctx.strokeStyle = '#c2410c';
    ctx.lineWidth = 6;
    ctx.beginPath();
    ctx.ellipse(COURT.hoopX, COURT.hoopY, COURT.rimRadius, 7, 0, Math.PI, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  _drawHoopFront(ctx) {
    ctx.save();
    ctx.strokeStyle = '#f97316';
    ctx.lineWidth = 6.5;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.ellipse(COURT.hoopX, COURT.hoopY, COURT.rimRadius, 7, 0, 0, Math.PI);
    ctx.stroke();
    ctx.restore();
  }
}

window.addEventListener('DOMContentLoaded', () => {
  window.game = new HoopsDuelGame();
});
