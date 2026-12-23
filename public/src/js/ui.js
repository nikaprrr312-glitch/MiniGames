/* ============================================================
   UI-ХЕЛПЕРЫ: тема, табы, тосты, модалки, анимация чисел, haptic
   ============================================================ */

const THEME_KEY = "app_theme";

export function haptic(type = "light") {
  try {
    const hf = window.Telegram?.WebApp?.HapticFeedback;
    if (!hf) return;
    if (type === "selection") hf.selectionChanged();
    else if (type === "success") hf.notificationOccurred("success");
    else if (type === "error") hf.notificationOccurred("error");
    else if (type === "warning") hf.notificationOccurred("warning");
    else hf.impactOccurred(type);
  } catch {
    // игнорируем в браузере
  }
}

/* ---------- Тема ---------- */
export function initTheme() {
  const html = document.documentElement;
  const saved = localStorage.getItem(THEME_KEY);
  const initial = saved === "light" || saved === "dark" ? saved : "dark";
  html.setAttribute("data-theme", initial);

  const metaTheme = document.querySelector('meta[name="theme-color"]');
  const syncMeta = () => {
    const isDark = html.getAttribute("data-theme") === "dark";
    if (metaTheme) metaTheme.setAttribute("content", isDark ? "#0D0E12" : "#F3F5F9");
  };
  syncMeta();

  const btn = document.getElementById("theme-toggle");
  if (!btn) return;

  btn.addEventListener("click", () => {
    const cur = html.getAttribute("data-theme");
    const next = cur === "dark" ? "light" : "dark";
    html.setAttribute("data-theme", next);
    localStorage.setItem(THEME_KEY, next);
    syncMeta();
    haptic("light");
  });
}

/* ---------- Табы (с плавающим индикатором) ---------- */
let tabsInitialized = false;

export function initTabs(onBeforeSwitch) {
  if (tabsInitialized) return;
  tabsInitialized = true;

  const tabs = Array.from(document.querySelectorAll(".tab[data-tab]"));
  const indicator = document.querySelector(".tabs__indicator");
  const screens = Array.from(document.querySelectorAll("[data-screen]"));

  if (!tabs.length) return;

  const order = tabs.map((t) => t.dataset.tab);

  function setActive(tabName, { silent = false } = {}) {
    const idx = order.indexOf(tabName);
    if (idx === -1) return;

    tabs.forEach((t) => {
      const active = t.dataset.tab === tabName;
      t.classList.toggle("tab--active", active);
      t.setAttribute("aria-selected", active ? "true" : "false");
    });

    if (indicator) {
      indicator.style.transform = `translateX(${idx * 100}%)`;
    }

    screens.forEach((s) => {
      const active = s.dataset.screen === tabName;
      s.classList.toggle("screen--active", active);
    });

    if (!silent) haptic("selection");
  }

  tabs.forEach((tab) => {
    tab.addEventListener("click", () => {
      const target = tab.dataset.tab;
      if (onBeforeSwitch && onBeforeSwitch(target) === false) {
        haptic("warning");
        return;
      }
      setActive(target);
    });
  });

  // Начальное состояние по активному табу в HTML
  const initialTab = tabs.find((t) => t.classList.contains("tab--active"))?.dataset.tab || "games";
  setActive(initialTab, { silent: true });

  window.__switchTab = (name) => setActive(name, { silent: true });
  window.__setTabSilent = (name) => setActive(name, { silent: true });
  window.__forceTab = (name) => setActive(name);
}

/* ---------- Тосты ---------- */
export function showToast(message, type = "info", duration = 2600) {
  const root = document.getElementById("toast-root") || document.body;
  const el = document.createElement("div");
  el.className = `toast ${type !== "info" ? `toast--${type}` : ""}`;
  el.textContent = message;
  root.appendChild(el);

  setTimeout(() => {
    el.classList.add("is-leaving");
    setTimeout(() => el.remove(), 200);
  }, duration);
}

/* ---------- Нижний лист (модалка) ---------- */
export function openSheet({ title, bodyHtml, actions = [] }) {
  return new Promise((resolve) => {
    const overlay = document.createElement("div");
    overlay.className = "modal-overlay";

    const sheet = document.createElement("div");
    sheet.className = "modal-sheet";
    sheet.innerHTML = `<div class="modal-sheet__title">${title}</div>${bodyHtml || ""}`;

    const actionsWrap = document.createElement("div");
    actionsWrap.style.display = "flex";
    actionsWrap.style.gap = "10px";

    actions.forEach((act) => {
      const btn = document.createElement("button");
      btn.type = "button";
      btn.className = act.primary ? "btn-primary" : "btn";
      if (!act.primary) {
        btn.style.background = "var(--bg-elevated)";
        btn.style.color = "var(--text-primary)";
        btn.style.boxShadow = "none";
      }
      btn.textContent = act.label;
      btn.addEventListener("click", () => {
        haptic("light");
        close(act.value ?? null);
      });
      actionsWrap.appendChild(btn);
    });

    sheet.appendChild(actionsWrap);
    overlay.appendChild(sheet);
    document.body.appendChild(overlay);

    function close(value) {
      overlay.style.opacity = "0";
      sheet.style.transform = "translateY(100%)";
      sheet.style.transition = "transform 200ms var(--ease-out)";
      setTimeout(() => {
        overlay.remove();
        resolve(value);
      }, 200);
    }

    overlay.addEventListener("click", (e) => {
      if (e.target === overlay) close(null);
    });
  });
}

/* ---------- Анимация чисел ---------- */
export function animateNumber(el, from, to, duration = 420, formatter = (v) => String(Math.round(v))) {
  if (!el) return;
  const start = performance.now();
  const delta = to - from;

  function frame(now) {
    const t = Math.min((now - start) / duration, 1);
    const eased = 1 - Math.pow(1 - t, 3);
    const val = from + delta * eased;
    el.textContent = formatter(val);
    if (t < 1) requestAnimationFrame(frame);
    else el.textContent = formatter(to);
  }
  requestAnimationFrame(frame);
}

/* ---------- Пульс элемента ---------- */
export function pulseElement(el) {
  if (!el) return;
  el.classList.remove("is-pulsing");
  void el.offsetWidth;
  el.classList.add("is-pulsing");
  setTimeout(() => el.classList.remove("is-pulsing"), 400);
}

/* ---------- Эффект выигрыша / проигрыша ---------- */
export function flashResult(container, isWin) {
  if (!container) return;
  const cls = isWin ? "playfield--win" : "playfield--lose";
  container.classList.remove("playfield--win", "playfield--lose");
  void container.offsetWidth;
  container.classList.add(cls);
  setTimeout(() => container.classList.remove(cls), 1600);
  haptic(isWin ? "success" : "error");
}