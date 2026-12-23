/* ============================================================
   ИГРОВЫЕ АНИМАЦИИ НА CANVAS
   Все функции возвращают Promise, резолвящийся по завершении
   ============================================================ */

/* Полифилл roundRect для старых Android WebView (Chrome < 99) */
if (typeof CanvasRenderingContext2D !== 'undefined' &&
    !CanvasRenderingContext2D.prototype.roundRect) {
  CanvasRenderingContext2D.prototype.roundRect = function (x, y, w, h, r) {
    if (w < 2 * r) r = w / 2;
    if (h < 2 * r) r = h / 2;
    this.moveTo(x + r, y);
    this.arcTo(x + w, y, x + w, y + h, r);
    this.arcTo(x + w, y + h, x, y + h, r);
    this.arcTo(x, y + h, x, y, r);
    this.arcTo(x, y, x + w, y, r);
    this.closePath();
    return this;
  };
}

/**
 * Анимация броска кубика.
 * @param {HTMLCanvasElement} canvas
 * @param {number} result - 1..6
 * @param {number} duration
 * @returns {Promise<void>}
 */
export function animateDiceRoll(canvas, result, duration = 800) {
  return new Promise((resolve) => {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const centerX = width / 2;
    const centerY = height / 2;
    const size = Math.min(width, height) * 0.6;
    const startTime = performance.now();
    let rafId;

    function drawDice(face, angle) {
      ctx.clearRect(0, 0, width, height);

      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.rotate(angle);
      ctx.translate(-centerX, -centerY);

      ctx.fillStyle = 'rgba(0,0,0,0.15)';
      ctx.beginPath();
      ctx.roundRect(centerX - size / 2 + 4, centerY - size / 2 + 4, size, size, 12);
      ctx.fill();

      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.roundRect(centerX - size / 2, centerY - size / 2, size, size, 12);
      ctx.fill();
      ctx.strokeStyle = '#cccccc';
      ctx.lineWidth = 2;
      ctx.stroke();

      ctx.fillStyle = '#000000';
      ctx.font = `bold ${size * 0.25}px ${getComputedStyle(document.documentElement).fontFamily || 'sans-serif'}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(face), centerX, centerY);

      ctx.restore();
    }

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const ease = 1 - Math.pow(1 - progress, 3);
      const angle = ease * Math.PI * 12;

      if (progress < 0.85) {
        drawDice(Math.floor(Math.random() * 6) + 1, angle);
      } else {
        drawDice(result, angle);
      }

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        cancelAnimationFrame(rafId);
        resolve();
      }
    }

    rafId = requestAnimationFrame(step);
  });
}

/**
 * Анимация вращения монеты (два полных оборота вокруг вертикальной оси).
 * @param {HTMLCanvasElement} canvas
 * @param {'heads'|'tails'} result
 * @param {number} duration
 * @returns {Promise<void>}
 */
export function animateCoinFlip(canvas, result, duration = 1000) {
  return new Promise((resolve) => {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const centerX = width / 2;
    const centerY = height / 2;
    const radius = Math.min(width, height) * 0.35;
    const startTime = performance.now();
    let rafId;

    function drawCoin(scaleX, side) {
      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(centerX, centerY);
      ctx.scale(scaleX, 1);

      ctx.fillStyle = 'rgba(0,0,0,0.2)';
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#ffd700';
      ctx.beginPath();
      ctx.arc(0, 0, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#b8860b';
      ctx.lineWidth = 3;
      ctx.stroke();

      ctx.fillStyle = '#000000';
      ctx.font = `bold ${radius * 0.5}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(side === 'heads' ? '🦅' : '🔢', 0, 0);
      ctx.restore();
    }

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      const ease = 1 - Math.pow(1 - progress, 3);

      // Два полных оборота: 0 → 4π
      const scaleX = progress < 1
        ? Math.cos(ease * Math.PI * 4)
        : 1;

      const side = progress < 0.85
        ? (Math.random() > 0.5 ? 'heads' : 'tails')
        : result;

      // На финальном кадре принудительно показываем result лицом
      drawCoin(progress < 1 ? scaleX : 1, side);

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        cancelAnimationFrame(rafId);
        resolve();
      }
    }

    rafId = requestAnimationFrame(step);
  });
}

/**
 * Конфетти при выигрыше.
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<void>}
 */
export function animateWin(canvas) {
  return new Promise((resolve) => {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const particles = [];
    const colors = ['#ff0055', '#00c851', '#ffbb33', '#667eea', '#ffffff'];

    for (let i = 0; i < 40; i++) {
      particles.push({
        x: width / 2,
        y: height / 2,
        vx: (Math.random() - 0.5) * 12,
        vy: (Math.random() - 0.5) * 12 - 2,
        size: Math.random() * 6 + 4,
        color: colors[Math.floor(Math.random() * colors.length)],
        rotation: Math.random() * 360,
        life: 1,
        decay: Math.random() * 0.015 + 0.005,
      });
    }

    const startTime = performance.now();
    const duration = 1500;
    let rafId;

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);
      ctx.clearRect(0, 0, width, height);

      particles.forEach((p) => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.25;
        p.rotation += 5;
        p.life -= p.decay;

        if (p.life > 0) {
          ctx.save();
          ctx.translate(p.x, p.y);
          ctx.rotate((p.rotation * Math.PI) / 180);
          ctx.globalAlpha = p.life;
          ctx.fillStyle = p.color;
          ctx.fillRect(-p.size / 2, -p.size / 2, p.size, p.size);
          ctx.restore();
        }
      });

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        cancelAnimationFrame(rafId);
        ctx.clearRect(0, 0, width, height);
        resolve();
      }
    }

    rafId = requestAnimationFrame(step);
  });
}

/**
 * Анимация проигрыша: тряска + красное затемнение.
 * @param {HTMLCanvasElement} canvas
 * @returns {Promise<void>}
 */
export function animateLose(canvas) {
  return new Promise((resolve) => {
    const ctx = canvas.getContext('2d');
    const { width, height } = canvas;
    const startTime = performance.now();
    const duration = 300;
    let rafId;

    // Снимок текущего содержимого canvas (может быть пустым — это ок)
    const imageData = ctx.getImageData(0, 0, width, height);

    function step(now) {
      const elapsed = now - startTime;
      const progress = Math.min(elapsed / duration, 1);

      const shake = (1 - progress) * 8;
      const shakeX = (Math.random() - 0.5) * shake;
      const shakeY = (Math.random() - 0.5) * shake;

      ctx.clearRect(0, 0, width, height);
      ctx.save();
      ctx.translate(shakeX, shakeY);
      ctx.putImageData(imageData, 0, 0);
      ctx.restore();

      ctx.fillStyle = `rgba(255, 0, 0, ${0.15 * (1 - progress)})`;
      ctx.fillRect(0, 0, width, height);

      if (progress < 1) {
        rafId = requestAnimationFrame(step);
      } else {
        cancelAnimationFrame(rafId);
        ctx.putImageData(imageData, 0, 0);
        resolve();
      }
    }

    rafId = requestAnimationFrame(step);
  });
}