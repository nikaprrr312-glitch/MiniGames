// public/src/games/solo/effects.js
export function easeOutBack(t) {
  const c1 = 1.70158, c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
}

export function easeOutElastic(t) {
  if (t === 0 || t === 1) return t;
  return Math.pow(2, -10 * t) * Math.sin((t * 10 - 0.75) * ((2 * Math.PI) / 3)) + 1;
}

export class ParticleSystem {
  constructor() { this.parts = []; }

  burst(x, y, opts = {}) {
    const {
      count = 20, color = "#00E676", speed = 4, spread = Math.PI * 2,
      angle = 0, gravity = 0.1, life = 40, size = 4, shape = "rect",
    } = opts;
    for (let i = 0; i < count; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const s = speed * (0.5 + Math.random());
      this.parts.push({
        x, y,
        vx: Math.cos(a) * s, vy: Math.sin(a) * s,
        gravity, life, maxLife: life,
        color, size: size * (0.5 + Math.random()),
        rot: Math.random() * Math.PI * 2,
        vr: (Math.random() - 0.5) * 0.3,
        shape,
      });
    }
  }

  update() {
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.x += p.vx; p.y += p.vy;
      p.vy += p.gravity;
      p.rot += p.vr;
      p.life--;
      if (p.life <= 0) this.parts.splice(i, 1);
    }
  }

  draw(ctx) {
    for (const p of this.parts) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, p.life / p.maxLife);
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      if (p.shape === "circle") {
        ctx.beginPath();
        ctx.arc(0, 0, p.size / 2, 0, Math.PI * 2);
        ctx.fill();
      } else {
        ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
      }
      ctx.restore();
    }
  }

  clear() { this.parts.length = 0; }
}

export function makeShaker() {
  let intensity = 0;
  return {
    shake(amount) { intensity = Math.max(intensity, amount); },
    apply(ctx) {
      if (intensity < 0.3) return;
      ctx.translate(
        (Math.random() - 0.5) * intensity * 2,
        (Math.random() - 0.5) * intensity * 2
      );
      intensity *= 0.85;
      if (intensity < 0.3) intensity = 0;
    },
    reset() { intensity = 0; },
  };
}