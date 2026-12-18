// Procedural Web Audio API Music & Sound Effects Engine for Hoops Duel 1v1

class SoundEngine {
  constructor() {
    this.ctx = null;
    this.masterGain = null;
    this.musicGain = null;
    this.sfxGain = null;
    this.musicEnabled = true;
    this.sfxEnabled = true;
    this.volume = 0.7;
    this.isPlayingMusic = false;
    this.clutchMode = false;
    this.step = 0;
    this.nextNoteTime = 0;
    this.schedulerTimer = null;
    this.noiseBuffer = null;
  }

  init() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') {
        this.ctx.resume();
      }
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    this.ctx = new AudioCtx();
    if (this.ctx.state === 'suspended') {
      this.ctx.resume();
    }

    this.masterGain = this.ctx.createGain();
    this.masterGain.gain.value = this.volume;
    this.masterGain.connect(this.ctx.destination);

    this.musicGain = this.ctx.createGain();
    this.musicGain.gain.value = this.musicEnabled ? 0.34 : 0;
    this.musicGain.connect(this.masterGain);

    this.sfxGain = this.ctx.createGain();
    this.sfxGain.gain.value = this.sfxEnabled ? 0.85 : 0;
    this.sfxGain.connect(this.masterGain);

    // Pre-generate 2 seconds of white noise for snare, hats, swish, crowd
    const bufferSize = this.ctx.sampleRate * 2;
    this.noiseBuffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = this.noiseBuffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
  }

  setVolume(val) {
    this.volume = Math.max(0, Math.min(1, val));
    if (this.masterGain && this.ctx) {
      this.masterGain.gain.setTargetAtTime(this.volume, this.ctx.currentTime, 0.02);
    }
  }

  setMusicEnabled(enabled) {
    this.musicEnabled = enabled;
    if (this.musicGain && this.ctx) {
      this.musicGain.gain.setTargetAtTime(enabled ? 0.34 : 0, this.ctx.currentTime, 0.05);
    }
    if (enabled && this.ctx && !this.isPlayingMusic) {
      this.startMusic();
    }
  }

  setSfxEnabled(enabled) {
    this.sfxEnabled = enabled;
    if (this.sfxGain && this.ctx) {
      this.sfxGain.gain.setTargetAtTime(enabled ? 0.85 : 0, this.ctx.currentTime, 0.02);
    }
  }

  setClutch(isClutch) {
    this.clutchMode = isClutch;
  }

  startMusic() {
    this.init();
    if (!this.ctx || this.isPlayingMusic) return;
    this.isPlayingMusic = true;
    this.step = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.05;
    this.schedulerTimer = setInterval(() => this._scheduleLoop(), 25);
  }

  stopMusic() {
    this.isPlayingMusic = false;
    if (this.schedulerTimer) {
      clearInterval(this.schedulerTimer);
      this.schedulerTimer = null;
    }
  }

  _scheduleLoop() {
    if (!this.ctx || !this.isPlayingMusic) return;
    const bpm = this.clutchMode ? 120 : 106;
    const sixteenth = 60 / bpm / 4;
    while (this.nextNoteTime < this.ctx.currentTime + 0.12) {
      this._playStep(this.step, this.nextNoteTime, sixteenth);
      this.nextNoteTime += sixteenth;
      this.step = (this.step + 1) % 64;
    }
  }

  _playStep(step, t, stepDur) {
    if (!this.musicEnabled) return;
    const barStep = step % 16;
    const bar = Math.floor(step / 16);

    // Kick drum pattern (boom-bap / arcade trap bounce)
    if (barStep === 0 || barStep === 6 || barStep === 10 || (this.clutchMode && barStep === 14)) {
      this._kick(t);
    }

    // Snare / clap on 4 and 12
    if (barStep === 4 || barStep === 12) {
      this._snare(t);
    }

    // Hi-hats
    if (barStep % 2 === 0 || (this.clutchMode && barStep % 2 === 1 && barStep > 8)) {
      this._hihat(t, barStep % 4 === 2 ? 0.14 : 0.07);
    }

    // Funky synth bassline (F minor pentatonic / Dorian progression: Fm7 - Ab - Bb - C7)
    const bassRoots = [87.31, 103.83, 116.54, 130.81]; // F2, Ab2, Bb2, C3
    const root = bassRoots[bar];
    if (barStep === 0) this._bass(t, root, stepDur * 3);
    if (barStep === 3) this._bass(t, root * 1.5, stepDur * 2);
    if (barStep === 6) this._bass(t, root, stepDur * 2.5);
    if (barStep === 10) this._bass(t, root * 1.189, stepDur * 2);
    if (barStep === 14) this._bass(t, root * 1.335, stepDur * 1.8);

    // Warm electric synth chords on bar start & syncopation
    const chords = [
      [174.61, 207.65, 261.63, 311.13], // Fm7
      [207.65, 261.63, 311.13, 392.00], // Abmaj7
      [233.08, 293.66, 349.23, 415.30], // Bb7
      [196.00, 246.94, 293.66, 349.23], // G/C flavor -> C7alt
    ];
    if (barStep === 0 || barStep === 10) {
      this._chord(t, chords[bar], barStep === 0 ? stepDur * 5 : stepDur * 3);
    }

    // Arcade lead arpeggio hook in bars 1 & 3 (or always in clutch mode)
    if (bar % 2 === 1 || this.clutchMode) {
      const leadScale = [523.25, 622.25, 698.46, 783.99, 932.33, 1046.5];
      if (barStep === 0 || barStep === 3 || barStep === 6 || barStep === 8 || barStep === 12) {
        const note = leadScale[(step * 3 + bar) % leadScale.length];
        this._lead(t, note, stepDur * 1.8);
      }
    }
  }

  _kick(t) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, t);
    osc.frequency.exponentialRampToValueAtTime(42, t + 0.11);
    gain.gain.setValueAtTime(0.95, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    osc.connect(gain);
    gain.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.25);
  }

  _snare(t) {
    // Noise snap
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(1800, t);
    filter.Q.value = 0.8;
    const nGain = this.ctx.createGain();
    nGain.gain.setValueAtTime(0.45, t);
    nGain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    noise.connect(filter);
    filter.connect(nGain);
    nGain.connect(this.musicGain);
    noise.start(t);
    noise.stop(t + 0.17);

    // Body tone
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(195, t);
    osc.frequency.exponentialRampToValueAtTime(95, t + 0.08);
    oGain.gain.setValueAtTime(0.35, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(oGain);
    oGain.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  _hihat(t, vol) {
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(7500, t);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.045);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    noise.start(t);
    noise.stop(t + 0.05);
  }

  _bass(t, freq, dur) {
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, t);
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(480, t);
    filter.frequency.exponentialRampToValueAtTime(160, t + dur);
    gain.gain.setValueAtTime(0.34, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.01);
  }

  _chord(t, freqs, dur) {
    freqs.forEach((f) => {
      const osc = this.ctx.createOscillator();
      const filter = this.ctx.createBiquadFilter();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      osc.frequency.setValueAtTime(f, t);
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1400, t);
      gain.gain.setValueAtTime(0.001, t);
      gain.gain.linearRampToValueAtTime(0.085, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
      osc.connect(filter);
      filter.connect(gain);
      gain.connect(this.musicGain);
      osc.start(t);
      osc.stop(t + dur + 0.02);
    });
  }

  _lead(t, freq, dur) {
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(freq, t);
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(2200, t);
    gain.gain.setValueAtTime(0.055, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.musicGain);
    osc.start(t);
    osc.stop(t + dur + 0.02);
  }

  // ==================== SOUND EFFECTS ====================

  playClick() {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(660, t);
    osc.frequency.exponentialRampToValueAtTime(980, t + 0.045);
    gain.gain.setValueAtTime(0.18, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.055);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.06);
  }

  playRelease(power = 0.7) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    // Air whoosh
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(380, t);
    filter.frequency.exponentialRampToValueAtTime(1400 + power * 600, t + 0.14);
    filter.Q.value = 1.6;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.24, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(t);
    noise.stop(t + 0.17);

    // Subtle release pop
    const osc = this.ctx.createOscillator();
    const oGain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(240 + power * 180, t);
    osc.frequency.exponentialRampToValueAtTime(420 + power * 200, t + 0.07);
    oGain.gain.setValueAtTime(0.15, t);
    oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.08);
    osc.connect(oGain);
    oGain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.09);
  }

  playSwish(isClean = true, isThree = false) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;

    // Crisp net whip noise
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(2800, t);
    filter.frequency.exponentialRampToValueAtTime(900, t + 0.22);
    filter.Q.value = 1.3;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(isClean ? 0.65 : 0.42, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.24);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(t);
    noise.stop(t + 0.25);

    // Reward chime
    const notes = isThree ? [587.33, 880, 1174.66] : [523.25, 783.99];
    notes.forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'triangle';
      const st = t + idx * 0.045;
      osc.frequency.setValueAtTime(f, st);
      oGain.gain.setValueAtTime(0.22, st);
      oGain.gain.exponentialRampToValueAtTime(0.001, st + 0.28);
      osc.connect(oGain);
      oGain.connect(this.sfxGain);
      osc.start(st);
      osc.stop(st + 0.29);
    });
  }

  playRimClank(intensity = 0.7) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const vol = Math.max(0.15, Math.min(0.65, intensity * 0.55));
    const partials = [310, 485, 770, 1140];
    partials.forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = i % 2 === 0 ? 'triangle' : 'sine';
      osc.frequency.setValueAtTime(freq * (0.97 + Math.random() * 0.06), t);
      osc.frequency.exponentialRampToValueAtTime(freq * 0.88, t + 0.14);
      gain.gain.setValueAtTime(vol / (i + 1.2), t);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.19);
    });
  }

  playBackboard(intensity = 0.7) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const vol = Math.max(0.15, Math.min(0.6, intensity * 0.5));
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(170, t);
    osc.frequency.exponentialRampToValueAtTime(68, t + 0.1);
    gain.gain.setValueAtTime(vol, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.12);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.13);
  }

  playBounce(intensity = 0.5) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(135, t);
    osc.frequency.exponentialRampToValueAtTime(52, t + 0.09);
    gain.gain.setValueAtTime(Math.min(0.45, intensity * 0.4), t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.1);
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.11);
  }

  playOnFire() {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    // Ignition roar + power chord
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(400, t);
    filter.frequency.exponentialRampToValueAtTime(2400, t + 0.25);
    filter.frequency.exponentialRampToValueAtTime(500, t + 0.65);
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.01, t);
    gain.gain.linearRampToValueAtTime(0.45, t + 0.15);
    gain.gain.exponentialRampToValueAtTime(0.001, t + 0.7);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(t);
    noise.stop(t + 0.72);

    [440, 554.37, 659.25, 880].forEach((f, idx) => {
      const osc = this.ctx.createOscillator();
      const oGain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(f, t + idx * 0.04);
      oGain.gain.setValueAtTime(0.11, t + idx * 0.04);
      oGain.gain.exponentialRampToValueAtTime(0.001, t + 0.55);
      osc.connect(oGain);
      oGain.connect(this.sfxGain);
      osc.start(t + idx * 0.04);
      osc.stop(t + 0.56);
    });
  }

  playCrowdCheer(big = false) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const dur = big ? 1.4 : 0.85;
    const noise = this.ctx.createBufferSource();
    noise.buffer = this.noiseBuffer;
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.setValueAtTime(900, t);
    filter.frequency.linearRampToValueAtTime(1400, t + dur * 0.35);
    filter.frequency.linearRampToValueAtTime(750, t + dur);
    filter.Q.value = 0.65;
    const gain = this.ctx.createGain();
    gain.gain.setValueAtTime(0.001, t);
    gain.gain.linearRampToValueAtTime(big ? 0.42 : 0.25, t + 0.14);
    gain.gain.exponentialRampToValueAtTime(0.001, t + dur);
    noise.connect(filter);
    filter.connect(gain);
    gain.connect(this.sfxGain);
    noise.start(t);
    noise.stop(t + dur + 0.05);
  }

  playCountdown(finalGo = false) {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(finalGo ? 987.77 : 523.25, t);
    gain.gain.setValueAtTime(0.28, t);
    gain.gain.exponentialRampToValueAtTime(0.001, t + (finalGo ? 0.35 : 0.16));
    osc.connect(gain);
    gain.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + (finalGo ? 0.36 : 0.17));
  }

  playBuzzer() {
    this.init();
    if (!this.ctx || !this.sfxEnabled) return;
    const t = this.ctx.currentTime;
    [138, 144, 210].forEach((freq) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'sawtooth';
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.2, t);
      gain.gain.setValueAtTime(0.2, t + 0.72);
      gain.gain.exponentialRampToValueAtTime(0.001, t + 0.95);
      osc.connect(gain);
      gain.connect(this.sfxGain);
      osc.start(t);
      osc.stop(t + 0.96);
    });
  }
}

window.soundEngine = new SoundEngine();
