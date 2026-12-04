// Resolves the backend base URL for the API client.
// - On the admin/server machine, nothing is saved → defaults to localhost:8100 (HRMS port).
// - On a reception desk, the server IP saved at login is used (set via electronAPI.saveServerUrl).
const DEFAULT_BACKEND = "http://localhost:8100/";

const normalize = (raw) => {
  let s = (raw || "").trim();
  if (!s) return DEFAULT_BACKEND;
  if (!/^https?:\/\//i.test(s)) s = "http://" + s;
  return s.replace(/\/+$/g, "") + "/";
};

// The API client resolves this before EVERY request, and each miss is an Electron IPC round-trip. The
// saved address changes only at login or in System Administration, so a short cache removes that
// per-request hop while still picking up a change within a couple of seconds.
const CACHE_MS = 2000;
let cached = null; // { at, url }

const getServerLink = async () => {
  try {
    if (cached && Date.now() - cached.at < CACHE_MS) {
      return { backendDesktopUrl: cached.url };
    }
    let backendUrl = DEFAULT_BACKEND;
    try {
      const saved = await window.electronAPI?.getServerUrl?.();
      if (saved) backendUrl = normalize(saved);
    } catch {
      /* electron API unavailable — fall back to default */
    }
    cached = { at: Date.now(), url: backendUrl };
    return { backendDesktopUrl: backendUrl };
  } catch (error) {
    console.error("Error resolving server link", error);
    return { backendDesktopUrl: DEFAULT_BACKEND };
  }
};

// Called after the address is changed (login / System Administration) so the next request uses it
// immediately instead of waiting out the cache window.
export const clearServerLinkCache = () => { cached = null; };

export default getServerLink;
