/* ============================================================
   ПЕРЕХОДЫ МЕЖДУ ЭКРАНАМИ
   Требует src/styles/transitions.css
   Все экраны должны иметь класс .screen
   ============================================================ */

/**
 * Плавный переход между экранами.
 * @param {string} screenId - id элемента или data-screen
 * @param {'forward'|'back'} direction
 */
export function navigateTo(screenId, direction = 'forward') {
  const currentScreen = document.querySelector('.screen-active');
  const nextScreen =
    document.getElementById(screenId) ||
    document.querySelector(`[data-screen="${screenId}"]`);

  if (!nextScreen) {
    console.warn(`Экран "${screenId}" не найден`);
    return;
  }
  if (currentScreen === nextScreen) return;

  const exitClass  = direction === 'forward' ? 'screen-exit-forward' : 'screen-exit-back';
  const enterClass = direction === 'forward' ? 'screen-enter-forward' : 'screen-enter-back';

  // 1. Готовим следующий экран в стартовой позиции
  nextScreen.classList.remove('hidden');
  nextScreen.classList.add(enterClass);

  // 2. Два rAF подряд, чтобы браузер успел отрисовать стартовую позицию
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      if (currentScreen) {
        currentScreen.classList.remove('screen-active');
        currentScreen.classList.add(exitClass);
      }
      nextScreen.classList.remove(enterClass);
      nextScreen.classList.add('screen-active');
    });
  });

  // 3. Чистим классы после завершения анимации
  setTimeout(() => {
    if (currentScreen) {
      currentScreen.classList.remove(exitClass);
      currentScreen.classList.add('hidden');
    }
    nextScreen.classList.remove(enterClass);
  }, 300);
}