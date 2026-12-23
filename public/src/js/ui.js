export function initTheme() {
  const saved = localStorage.getItem('theme') || 'dark';
  document.documentElement.setAttribute('data-theme', saved);

  const btn = document.getElementById('theme-toggle');
  if (!btn) return;

  const updateIcon = () => {
    const cur = document.documentElement.getAttribute('data-theme');
    btn.textContent = cur === 'dark' ? '🌙' : '☀️';
  };
  updateIcon();

  btn.addEventListener('click', () => {
    const cur = document.documentElement.getAttribute('data-theme');
    const next = cur === 'dark' ? 'light' : 'dark';
    document.documentElement.setAttribute('data-theme', next);
    localStorage.setItem('theme', next);
    updateIcon();
    window.Telegram?.WebApp?.HapticFeedback?.impactOccurred('light');
  });
}

export function initTabs() {
  const tabs = document.querySelectorAll('.tab');
  const screens = document.querySelectorAll('[data-screen]');

  tabs.forEach((tab) => {
    tab.addEventListener('click', () => {
      const target = tab.dataset.tab;
      tabs.forEach((t) => t.classList.toggle('tab--active', t === tab));
      screens.forEach((s) => {
        s.style.display = s.dataset.screen === target ? 'flex' : 'none';
      });
      window.Telegram?.WebApp?.HapticFeedback?.selectionChanged();
    });
  });
}