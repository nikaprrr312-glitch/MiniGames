// JWT админа храним в sessionStorage: исчезает при закрытии вкладки.
const KEY = "admin_session";

export function getSession() {
  try {
    const s = JSON.parse(sessionStorage.getItem(KEY));
    if (!s?.token || s.exp * 1000 < Date.now()) return null; // протух — считаем невалидной
    return s;
  } catch { return null; }
}

export function setSession({ token, expires_in, admin }) {
  sessionStorage.setItem(KEY, JSON.stringify({
    token,
    exp: Math.floor(Date.now() / 1000) + expires_in,
    admin,
  }));
}

export function clearSession() { sessionStorage.removeItem(KEY); }