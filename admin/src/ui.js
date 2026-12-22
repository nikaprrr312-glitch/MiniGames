// UI-примитивы. esc() обязателен: nickname и тексты — пользовательские данные (анти-XSS).
export const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) =>
  ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

export const fmtNum = (n) => Number(n ?? 0).toLocaleString("ru-RU", { maximumFractionDigits: 2 });
export const fmtDate = (s) => s ? new Date(s).toLocaleString("ru-RU", { dateStyle: "short", timeStyle: "short" }) : "—";

export function toast(msg, type = "ok") {
  const el = document.createElement("div");
  el.className = `toast toast--${type}`;
  el.textContent = msg;
  document.getElementById("toasts").appendChild(el);
  setTimeout(() => el.remove(), 4000);
}

export function tableHTML(cols, rows, renderRow, empty = "Нет данных") {
  if (!rows.length) return `<p class="muted">${esc(empty)}</p>`;
  return `<div class="table-wrap"><table><thead><tr>${cols.map((c) => `<th>${esc(c)}</th>`).join("")}</tr></thead>
    <tbody>${rows.map(renderRow).join("")}</tbody></table></div>`;
}

export function pagerHTML(page, total, size) {
  const pages = Math.max(1, Math.ceil((total ?? 0) / size));
  return `<div class="pager">
    <button class="btn btn--ghost" data-page="prev" ${page === 0 ? "disabled" : ""}>← Назад</button>
    <span class="muted">Стр. ${page + 1} из ${pages} · всего ${total ?? 0}</span>
    <button class="btn btn--ghost" data-page="next" ${page + 1 >= pages ? "disabled" : ""}>Вперёд →</button>
  </div>`;
}

// Универсальная модалка: confirm (withInput=false) или prompt (withInput=true)
function modal({ title, text = "", withInput = false, placeholder = "" }) {
  return new Promise((resolve) => {
    const box = document.getElementById("modal");
    const input = document.getElementById("modal-input");
    document.getElementById("modal-title").textContent = title;
    document.getElementById("modal-text").textContent = text;
    input.hidden = !withInput;
    input.value = "";
    input.placeholder = placeholder;
    box.hidden = false;
    if (withInput) input.focus();

    const close = (value) => {
      box.hidden = true;
      ok.onclick = cancel.onclick = null;
      resolve(value);
    };
    const ok = document.getElementById("modal-ok");
    const cancel = document.getElementById("modal-cancel");
    ok.onclick = () => close(withInput ? input.value.trim() : true);
    cancel.onclick = () => close(withInput ? null : false);
  });
}
export const confirmModal = (title, text) => modal({ title, text });
export const promptModal = (title, text, placeholder) => modal({ title, text, withInput: true, placeholder });

export function debounce(fn, ms = 350) {
  let t = 0;
  return (...args) => { clearTimeout(t); t = setTimeout(() => fn(...args), ms); };
}