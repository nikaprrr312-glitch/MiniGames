/* ============================================================
   UI-ХЕЛПЕРЫ: тема, табы, тосты (со свайпом), модалки, анимация чисел, haptic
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
  } catch {}
}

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
    if (indicator) indicator.style.transform = `translateX(${idx * 100}%)`;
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

  const initialTab = tabs.find((t) => t.classList.contains("tab--active"))?.dataset.tab || "games";
  setActive(initialTab, { silent: true });

  window.__switchTab = (name) => setActive(name, { silent: true });
  window.__setTabSilent = (name) => setActive(name, { silent: true });
  window.__forceTab = (name) => setActive(name);
}

/* ---------- ТОСТЫ СО СВАЙПОМ ---------- */
export function showToast(message, type = "info", duration = 3200) {
  const root = document.getElementById("toast-root") || document.body;
  const el = document.createElement("div");
  el.className = `toast ${type !== "info" ? `toast--${type}` : ""}`;
  el.textContent = message;
  el.style.willChange = "transform, opacity";
  root.appendChild(el);

  let dismissed = false;
  const dismiss = (dirX = 0) => {
    if (dismissed) return;
    dismissed = true;
    el.style.transform = `translateX(${dirX * 130}%)`;
    el.style.opacity = "0";
    setTimeout(() => el.remove(), 200);
  };

  const timer = setTimeout(() => dismiss(1), duration);

  let startX = 0, startY = 0, tracking = false;
  const onStart = (e) => {
    const t = e.touches?.[0] || e;
    startX = t.clientX;
    startY = t.clientY;
    tracking = true;
    clearTimeout(timer);
  };
  const onMove = (e) => {
    if (!tracking) return;
    const t = e.touches?.[0] || e;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (Math.abs(dx) > 6 || Math.abs(dy) > 6) {
      const tx = Math.abs(dx) > Math.abs(dy) ? dx * 0.7 : 0;
      const ty = Math.min(0, dy * 0.7);
      el.style.transform = `translate(${tx}px, ${ty}px)`;
      el.style.opacity = String(Math.max(0.3, 1 - (Math.abs(dx) + Math.abs(dy)) / 400));
    }
  };
  const onEnd = (e) => {
    if (!tracking) return;
    tracking = false;
    const t = e.changedTouches?.[0] || e;
    const dx = t.clientX - startX;
    const dy = t.clientY - startY;
    if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy)) {
      dismiss(dx > 0 ? 1 : -1);
    } else if (dy < -40 && Math.abs(dy) > Math.abs(dx)) {
      // Свайп вверх — закрыть
      el.style.transform = "translateY(-120%)";
      el.style.opacity = "0";
      setTimeout(() => el.remove(), 200);
      dismissed = true;
    } else {
      el.style.transform = "";
      el.style.opacity = "";
      // Возобновляем автозакрытие
      setTimeout(() => { if (!dismissed) dismiss(1); }, 1800);
    }
  };

  el.addEventListener("touchstart", onStart, { passive: true });
  el.addEventListener("touchmove", onMove, { passive: true });
  el.addEventListener("touchend", onEnd, { passive: true });
  el.addEventListener("mousedown", onStart);
  el.addEventListener("mousemove", onMove);
  el.addEventListener("mouseup", onEnd);

  el.addEventListener("click", () => dismiss(1));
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
      setTimeout(() => { overlay.remove(); resolve(value); }, 200);
    }

    overlay.addEventListener("click", (e) => { if (e.target === overlay) close(null); });
  });
}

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

export function pulseElement(el) {
  if (!el) return;
  el.classList.remove("is-pulsing");
  void el.offsetWidth;
  el.classList.add("is-pulsing");
  setTimeout(() => el.classList.remove("is-pulsing"), 400);
}

export function flashResult(container, isWin) {
  if (!container) return;
  const cls = isWin ? "playfield--win" : "playfield--lose";
  container.classList.remove("playfield--win", "playfield--lose");
  void container.offsetWidth;
  container.classList.add(cls);
  setTimeout(() => container.classList.remove(cls), 1600);
  haptic(isWin ? "success" : "error");
}