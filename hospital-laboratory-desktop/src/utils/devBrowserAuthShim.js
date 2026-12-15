/**
 * DEV/TEST-ONLY SHIM. Not for production use.
 *
 * The whole app stores its login token via `window.electronAPI` (getUserData/saveUserData/
 * deleteUserData), which the real preload script backs with Electron's own secure storage. Opened in
 * a plain browser (e.g. the Vite dev server for manual testing, no Electron) `window.electronAPI` does
 * not exist, so login "succeeds" but the token is silently dropped — every request after that is
 * unauthenticated.
 *
 * This installs a minimal localStorage-backed stand-in, and ONLY when `window.electronAPI` is absent —
 * inside the packaged app, or Electron's own dev mode, the real preload-provided API is untouched, so
 * this changes nothing there. It exists purely so the app is testable in a browser; it is not a
 * supported way to run the real system (no printing, server-discovery, or update support).
 */
if (typeof window !== "undefined" && !window.electronAPI) {
  const KEY = "__dev_browser_auth__";
  window.electronAPI = {
    getUserData: async () => {
      try { const raw = localStorage.getItem(KEY); return raw ? JSON.parse(raw) : null; }
      catch { return null; }
    },
    saveUserData: async (data) => {
      try { localStorage.setItem(KEY, JSON.stringify(data)); } catch { /* ignore */ }
    },
    deleteUserData: async () => {
      try { localStorage.removeItem(KEY); } catch { /* ignore */ }
    },
  };
}
