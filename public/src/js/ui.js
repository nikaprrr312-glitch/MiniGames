/* ============================================================
   UI-ХЕЛПЕРЫ
   ============================================================ */

/**
 * Показывает toast-уведомление сверху экрана.
 * Анимация появления/исчезновения — полностью на CSS.
 * @param {string} message
 * @param {'success'|'error'|'warning'} type
 */
export function showToast(message, type = 'success') {
  const existing = document.querySelector('.toast');
  if (existing) existing.remove();

  const toast = document.createElement('div');
  toast.className = `toast ${type}`;
  toast.textContent = message;
  document.body.appendChild(toast);

  setTimeout(() => {
    toast.classList.add('hide');
    setTimeout(() => toast.remove(), 200);
  }, 3000);
}

/**
 * Открывает модальное окно с произвольным HTML.
 * @param {string} contentHtml
 * @returns {Promise<void>} резолвится при закрытии
 */
export function showModal(contentHtml) {
  return new Promise((resolve) => {
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-content">
        ${contentHtml}
        <button class="btn btn-danger" id="modal-close" style="margin-top: 16px; width: 100%;">Закрыть</button>
      </div>
    `;
    document.body.appendChild(modal);

    const closeBtn = modal.querySelector('#modal-close');

    function close() {
      modal.style.animation = 'fadeOut 200ms var(--ease-out) forwards';
      modal.removeEventListener('click', backdropHandler);
      setTimeout(() => {
        modal.remove();
        resolve();
      }, 200);
    }

    function backdropHandler(e) {
      if (e.target === modal) close();
    }

    closeBtn.addEventListener('click', close);
    modal.addEventListener('click', backdropHandler);
  });
}

/**
 * Плавно анимирует число в элементе (requestAnimationFrame, ease-out).
 * @param {HTMLElement} element
 * @param {number} from
 * @param {number} to
 * @param {number} duration
 */
export function animateNumber(element, from, to, duration = 400) {
  const startTime = performance.now();
  const diff = to - from;

  function step(now) {
    const elapsed = now - startTime;
    const progress = Math.min(elapsed / duration, 1);
    const ease = 1 - Math.pow(1 - progress, 3);
    element.textContent = Math.floor(from + diff * ease);

    if (progress < 1) {
      requestAnimationFrame(step);
    } else {
      element.textContent = to;
    }
  }
  requestAnimationFrame(step);
}

/**
 * Добавляет класс pulse на 300 мс.
 * @param {HTMLElement} element
 */
export function pulseElement(element) {
  element.classList.add('pulse');
  setTimeout(() => element.classList.remove('pulse'), 300);
}

/**
 * Haptic feedback через Telegram WebApp.
 * @param {'light'|'medium'|'heavy'|'rigid'|'soft'} type
 */
export function hapticFeedback(type = 'light') {
  if (window.Telegram?.WebApp?.HapticFeedback) {
    window.Telegram.WebApp.HapticFeedback.impactOccurred(type);
  }
}

/**
 * Подписка на смену темы Telegram.
 * CSS-переменные --tg-theme-* Telegram подменяет сам,
 * поэтому здесь только кастомная логика (например, пересчёт цветов canvas).
 */
export function setTheme() {
  if (window.Telegram?.WebApp) {
    window.Telegram.WebApp.onEvent('themeChanged', () => {
      // При необходимости — кастомная логика
    });
  }
}