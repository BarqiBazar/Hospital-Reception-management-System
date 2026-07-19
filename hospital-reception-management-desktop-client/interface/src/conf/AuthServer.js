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

const getServerLink = async () => {
  try {
    let backendUrl = DEFAULT_BACKEND;
    try {
      const saved = await window.electronAPI?.getServerUrl?.();
      if (saved) backendUrl = normalize(saved);
    } catch {
      /* electron API unavailable — fall back to default */
    }
    return { backendDesktopUrl: backendUrl };
  } catch (error) {
    console.error("Error resolving server link", error);
    return { backendDesktopUrl: DEFAULT_BACKEND };
  }
};

export default getServerLink;
