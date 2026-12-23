/* ============================================================
   ОПТИМИЗАЦИИ
   ============================================================ */

export function preloadImages(urls) {
  return Promise.all(
    urls.map((url) => new Promise((resolve) => {
      const img = new Image();
      img.onload = resolve;
      img.onerror = resolve; // не роняем приложение из-за одной иконки
      img.src = url;
    }))
  );
}

export function debounce(fn, delay) {
  let timer;
  return function (...args) {
    clearTimeout(timer);
    timer = setTimeout(() => fn.apply(this, args), delay);
  };
}

export function throttle(fn, limit) {
  let inThrottle;
  return function (...args) {
    if (!inThrottle) {
      fn.apply(this, args);
      inThrottle = true;
      setTimeout(() => (inThrottle = false), limit);
    }
  };
}

export function rafThrottle(fn) {
  let ticking = false;
  return function (...args) {
    if (!ticking) {
      requestAnimationFrame(() => {
        fn.apply(this, args);
        ticking = false;
      });
      ticking = true;
    }
  };
}

/* Vite-совместимый lazy-load игр: import.meta.glob статически анализируется при сборке */
const gameModules = import.meta.glob('../games/*/index.js');

/**
 * Динамически подгружает модуль игры.
 * @param {string} gameSlug - 'dice' | 'coin' | 'mines' | 'guess'
 * @returns {Promise<object>}
 */
export async function lazyLoadGame(gameSlug) {
  const key = `../games/${gameSlug}/index.js`;
  const loader = gameModules[key];
  if (!loader) {
    throw new Error(`Игра "${gameSlug}" не найдена (${key})`);
  }
  return loader();
}