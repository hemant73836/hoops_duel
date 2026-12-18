// Physics, Rim/Backboard Collision, Spring Net, and Particle Engine

const COURT = {
  width: 1200,
  height: 675,
  floorY: 560,
  gravity: 1120,
  hoopX: 992,
  hoopY: 238,
  rimRadius: 31, // half of 62px opening
  rimTubeRadius: 5,
  boardX: 1042,
  boardTop: 146,
  boardBottom: 266,
  ballRadius: 15,
};

// Solve ideal launch speed so projectile passes through (targetX, targetY) at upward angle rad
function solveIdealSpeed(startX, startY, targetX, targetY, angleRad, gravity = COURT.gravity) {
  const dx = targetX - startX;
  const dy = targetY - startY;
  const cosA = Math.cos(angleRad);
  const sinA = Math.sin(angleRad);
  const denom = cosA * cosA * (dx * Math.tan(angleRad) + dy);
  if (denom <= 10 || Math.abs(cosA) < 0.05) {
    return 750;
  }
  const vSq = (0.5 * gravity * dx * dx) / denom;
  return Math.sqrt(Math.max(10000, vSq));
}

// Convert meter value [0..1] to launch speed around ideal speed (sweet spot at 0.74)
function meterToSpeed(meter, idealSpeed) {
  const sweetSpot = 0.74;
  // Gentle plateau inside the emerald swish window [0.69..0.79] so green releases feel crisp
  const delta = meter - sweetSpot;
  if (Math.abs(delta) <= 0.05) {
    return idealSpeed * (1.0 + delta * 0.25);
  }
  if (meter < sweetSpot) {
    const t = meter / (sweetSpot - 0.05);
    return idealSpeed * (0.54 + 0.4475 * t);
  }
  const t = (meter - (sweetSpot + 0.05)) / (1 - (sweetSpot + 0.05));
  return idealSpeed * (1.0125 + 0.145 * t);
}

class SpringNet {
  constructor(hoopX, hoopY, rimRadius) {
    this.hoopX = hoopX;
    this.hoopY = hoopY;
    this.rimRadius = rimRadius;
    this.cols = 5;
    this.rows = 4;
    this.nodes = [];
    this.reset();
  }

  reset() {
    this.nodes = [];
    const netHeight = 52;
    for (let r = 0; r < this.rows; r++) {
      const row = [];
      const rowFrac = r / (this.rows - 1);
      const halfW = this.rimRadius * (0.94 - rowFrac * 0.34);
      const y = this.hoopY + 2 + rowFrac * netHeight;
      for (let c = 0; c < this.cols; c++) {
        const colFrac = (c / (this.cols - 1)) * 2 - 1;
        const x = this.hoopX + colFrac * halfW;
        row.push({
          x,
          y,
          restX: x,
          restY: y,
          vx: 0,
          vy: 0,
          pinned: r === 0,
        });
      }
      this.nodes.push(row);
    }
  }

  impulse(ballX, ballY, ballVx, ballVy) {
    for (let r = 1; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const n = this.nodes[r][c];
        const dx = n.x - ballX;
        const dy = n.y - ballY;
        const dist = Math.hypot(dx, dy);
        if (dist < 42) {
          const factor = (1 - dist / 42) * 0.42;
          n.vx += ballVx * factor + (dx > 0 ? 55 : -55);
          n.vy += Math.min(260, Math.abs(ballVy) * factor * 0.7);
        }
      }
    }
  }

  update(dt) {
    const k = 160;
    const damp = Math.pow(0.06, dt);
    for (let r = 1; r < this.rows; r++) {
      for (let c = 0; c < this.cols; c++) {
        const n = this.nodes[r][c];
        const fx = (n.restX - n.x) * k;
        const fy = (n.restY - n.y) * k;
        n.vx = (n.vx + fx * dt) * damp;
        n.vy = (n.vy + fy * dt) * damp;
        n.x += n.vx * dt;
        n.y += n.vy * dt;
      }
    }
  }

  draw(ctx) {
    ctx.save();
    ctx.strokeStyle = 'rgba(245, 248, 255, 0.85)';
    ctx.lineWidth = 2.1;
    ctx.lineCap = 'round';

    // Diagonal diamond mesh
    for (let r = 0; r < this.rows - 1; r++) {
      for (let c = 0; c < this.cols; c++) {
        const a = this.nodes[r][c];
        const bDown = this.nodes[r + 1][c];
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(bDown.x, bDown.y);
        ctx.stroke();

        if (c < this.cols - 1) {
          const bRight = this.nodes[r + 1][c + 1];
          const aRight = this.nodes[r][c + 1];
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(bRight.x, bRight.y);
          ctx.moveTo(aRight.x, aRight.y);
          ctx.lineTo(bDown.x, bDown.y);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
  }
}

class ParticleSystem {
  constructor() {
    this.particles = [];
    this.popups = [];
  }

  emitSparks(x, y, color, count = 12, speed = 220) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const sp = (0.35 + Math.random() * 0.75) * speed;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40,
        size: 2.5 + Math.random() * 3.5,
        color,
        life: 0.4 + Math.random() * 0.35,
        maxLife: 0.75,
        gravity: 420,
        type: 'spark',
      });
    }
  }

  emitFireTrail(x, y) {
    const colors = ['#ffeb3b', '#ff9800', '#ff3d00'];
    for (let i = 0; i < 2; i++) {
      this.particles.push({
        x: x + (Math.random() - 0.5) * 12,
        y: y + (Math.random() - 0.5) * 12,
        vx: (Math.random() - 0.5) * 45,
        vy: -30 - Math.random() * 65,
        size: 5 + Math.random() * 6,
        color: colors[Math.floor(Math.random() * colors.length)],
        life: 0.25 + Math.random() * 0.2,
        maxLife: 0.45,
        gravity: -80,
        type: 'fire',
      });
    }
  }

  emitConfetti(count = 70) {
    const palette = ['#38bdf8', '#f97316', '#facc15', '#4ade80', '#f472b6', '#ffffff'];
    for (let i = 0; i < count; i++) {
      this.particles.push({
        x: 200 + Math.random() * 800,
        y: -20 - Math.random() * 140,
        vx: (Math.random() - 0.5) * 260,
        vy: 120 + Math.random() * 200,
        size: 6 + Math.random() * 6,
        rot: Math.random() * Math.PI * 2,
        vRot: (Math.random() - 0.5) * 10,
        color: palette[Math.floor(Math.random() * palette.length)],
        life: 2.8 + Math.random() * 1.4,
        maxLife: 4.2,
        gravity: 110,
        type: 'confetti',
      });
    }
  }

  addPopup(x, y, text, color = '#ffffff', scale = 1) {
    this.popups.push({
      x,
      y,
      text,
      color,
      scale,
      life: 1.15,
      maxLife: 1.15,
      vy: -58,
    });
  }

  update(dt) {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const p = this.particles[i];
      p.life -= dt;
      if (p.life <= 0) {
        this.particles.splice(i, 1);
        continue;
      }
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
      if (p.rot !== undefined) {
        p.rot += p.vRot * dt;
      }
    }

    for (let i = this.popups.length - 1; i >= 0; i--) {
      const pop = this.popups[i];
      pop.life -= dt;
      if (pop.life <= 0) {
        this.popups.splice(i, 1);
        continue;
      }
      pop.y += pop.vy * dt;
      pop.vy *= Math.pow(0.25, dt);
    }
  }

  draw(ctx) {
    for (const p of this.particles) {
      const alpha = Math.max(0, Math.min(1, p.life / p.maxLife));
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      if (p.type === 'confetti') {
        ctx.translate(p.x, p.y);
        ctx.rotate(p.rot || 0);
        ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size * 0.55);
      } else {
        ctx.beginPath();
        ctx.arc(p.x, p.y, p.size * (p.type === 'fire' ? alpha : 1), 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    for (const pop of this.popups) {
      const t = pop.life / pop.maxLife;
      const alpha = t < 0.25 ? t / 0.25 : 1;
      const popScale = pop.scale * (t > 0.85 ? 1 + (1 - t) * 1.4 : 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.translate(pop.x, pop.y);
      ctx.scale(popScale, popScale);
      ctx.font = '900 26px "Outfit", system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.lineWidth = 5;
      ctx.strokeStyle = 'rgba(10, 14, 26, 0.9)';
      ctx.strokeText(pop.text, 0, 0);
      ctx.fillStyle = pop.color;
      ctx.fillText(pop.text, 0, 0);
      ctx.restore();
    }
  }
}

class Basketball {
  constructor({ owner, x, y, vx, vy, color, isMoneyBall = false, onFire = false, spotPoints = 2 }) {
    this.owner = owner;
    this.x = x;
    this.y = y;
    this.prevY = y;
    this.vx = vx;
    this.vy = vy;
    this.radius = COURT.ballRadius;
    this.angle = 0;
    this.spin = (vx >= 0 ? 1 : -1) * 9.5;
    this.color = color;
    this.isMoneyBall = isMoneyBall;
    this.onFire = onFire;
    this.spotPoints = spotPoints;

    this.touchedRim = false;
    this.touchedBoard = false;
    this.scored = false;
    this.resolved = false;
    this.floorBounces = 0;
    this.trail = [];
    this.age = 0;
    this.fade = 1;
  }

  update(dt, net, particles, callbacks) {
    this.age += dt;
    this.prevY = this.y;

    this.trail.push({ x: this.x, y: this.y });
    if (this.trail.length > 14) this.trail.shift();

    if (this.onFire && !this.resolved) {
      particles.emitFireTrail(this.x, this.y);
    }

    // Sub-step integration for crisp rim/backboard collision
    const subSteps = 3;
    const sdt = dt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      this.vy += COURT.gravity * sdt;
      this.x += this.vx * sdt;
      this.y += this.vy * sdt;
      this.angle += this.spin * sdt;

      this._collideBackboard(callbacks);
      this._collideRimPoints(callbacks);
      this._checkScore(net, particles, callbacks);
      this._collideFloor(callbacks);
    }

    // Fade out settled balls after floor bounces or offscreen
    if (this.floorBounces >= 2 || this.x > COURT.width + 60 || this.x < -60) {
      if (!this.resolved) {
        this.resolved = true;
        if (!this.scored && callbacks.onMiss) {
          callbacks.onMiss(this);
        }
      }
      this.fade -= dt * 2.2;
    }
  }

  _collideBackboard(callbacks) {
    const bx = COURT.boardX;
    if (
      this.y + this.radius > COURT.boardTop &&
      this.y - this.radius < COURT.boardBottom
    ) {
      // Front face of backboard
      if (this.x + this.radius > bx && this.x - this.radius < bx + 10 && this.vx > 0) {
        this.x = bx - this.radius;
        this.vx = -this.vx * 0.72;
        this.vy *= 0.88;
        this.spin = -this.spin * 0.6;
        if (!this.touchedBoard) {
          this.touchedBoard = true;
        }
        if (callbacks.onBoardHit) callbacks.onBoardHit(this, Math.abs(this.vx) / 600);
      }
    }
  }

  _collideRimPoints(callbacks) {
    const rimPoints = [
      { x: COURT.hoopX - COURT.rimRadius, y: COURT.hoopY },
      { x: COURT.hoopX + COURT.rimRadius, y: COURT.hoopY },
    ];
    const minDist = this.radius + COURT.rimTubeRadius;

    for (const pt of rimPoints) {
      const dx = this.x - pt.x;
      const dy = this.y - pt.y;
      const dist = Math.hypot(dx, dy);
      if (dist > 0.001 && dist < minDist) {
        const nx = dx / dist;
        const ny = dy / dist;
        // Push out
        const overlap = minDist - dist;
        this.x += nx * overlap;
        this.y += ny * overlap;

        const vn = this.vx * nx + this.vy * ny;
        if (vn < 0) {
          const restitution = 0.64;
          this.vx -= (1 + restitution) * vn * nx;
          this.vy -= (1 + restitution) * vn * ny;
          this.vx *= 0.92;
          this.spin = (this.vx >= 0 ? 1 : -1) * 7;
          this.touchedRim = true;
          if (callbacks.onRimHit) {
            callbacks.onRimHit(this, Math.min(1, Math.abs(vn) / 550), pt.x, pt.y);
          }
        }
      }
    }
  }

  _checkScore(net, particles, callbacks) {
    if (this.scored) return;
    // Ball must pass downward through hoop plane inside rim inner opening
    const prevAbove = this.prevY <= COURT.hoopY + 2;
    const nowBelow = this.y > COURT.hoopY + 2;
    if (prevAbove && nowBelow && this.vy > 0) {
      const innerHalf = COURT.rimRadius - 3;
      if (Math.abs(this.x - COURT.hoopX) <= innerHalf) {
        this.scored = true;
        this.resolved = true;
        net.impulse(this.x, this.y, this.vx, this.vy);
        // Gentle drag through nylon net
        this.vx *= 0.38;
        this.vy *= 0.58;
        if (callbacks.onScore) callbacks.onScore(this);
      }
    }
  }

  _collideFloor(callbacks) {
    if (this.y + this.radius >= COURT.floorY) {
      this.y = COURT.floorY - this.radius;
      if (Math.abs(this.vy) > 95) {
        this.vy = -this.vy * 0.66;
        this.vx *= 0.85;
        this.floorBounces++;
        if (callbacks.onFloorBounce) {
          callbacks.onFloorBounce(this, Math.min(1, Math.abs(this.vy) / 520));
        }
      } else {
        this.vy = 0;
        this.vx *= 0.9;
        this.floorBounces = Math.max(this.floorBounces, 2);
      }
    }
  }

  draw(ctx) {
    if (this.fade <= 0) return;
    ctx.save();
    ctx.globalAlpha = Math.max(0, Math.min(1, this.fade));

    // Motion trail
    for (let i = 0; i < this.trail.length; i++) {
      const pt = this.trail[i];
      const frac = (i + 1) / this.trail.length;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, this.radius * frac * 0.72, 0, Math.PI * 2);
      ctx.fillStyle = this.onFire
        ? `rgba(255, 130, 30, ${frac * 0.32})`
        : this.isMoneyBall
          ? `rgba(250, 204, 21, ${frac * 0.25})`
          : `${this.color}33`;
      ctx.fill();
    }

    // Ball body
    ctx.translate(this.x, this.y);
    ctx.rotate(this.angle);

    const grad = ctx.createRadialGradient(-4, -5, 2, 0, 0, this.radius);
    if (this.isMoneyBall) {
      grad.addColorStop(0, '#fef08a');
      grad.addColorStop(0.55, '#eab308');
      grad.addColorStop(1, '#a16207');
    } else {
      grad.addColorStop(0, '#fdba74');
      grad.addColorStop(0.55, '#ea580c');
      grad.addColorStop(1, '#9a3412');
    }

    ctx.beginPath();
    ctx.arc(0, 0, this.radius, 0, Math.PI * 2);
    ctx.fillStyle = grad;
    ctx.fill();

    // Owner colored ring accent so both players' balls are unmistakable
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = this.color;
    ctx.stroke();

    // Basketball seams
    ctx.strokeStyle = 'rgba(28, 16, 8, 0.78)';
    ctx.lineWidth = 1.6;
    ctx.beginPath();
    ctx.moveTo(-this.radius, 0);
    ctx.lineTo(this.radius, 0);
    ctx.moveTo(0, -this.radius);
    ctx.lineTo(0, this.radius);
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(-this.radius * 0.75, 0, this.radius * 0.75, -0.85, 0.85);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(this.radius * 0.75, 0, this.radius * 0.75, Math.PI - 0.85, Math.PI + 0.85);
    ctx.stroke();

    ctx.restore();
  }
}

window.COURT = COURT;
window.solveIdealSpeed = solveIdealSpeed;
window.meterToSpeed = meterToSpeed;
window.SpringNet = SpringNet;
window.ParticleSystem = ParticleSystem;
window.Basketball = Basketball;
