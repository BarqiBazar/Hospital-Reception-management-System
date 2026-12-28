/** Pure helpers for the update screens. */

const VERSION = /^\d+\.\d+\.\d+$/;

/** -1, 0 or 1 for two x.y.z numbers. */
export const compareVersions = (a, b) => {
  const [x, y] = [a, b].map((v) => String(v).split(".").map(Number));
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] > y[i] ? 1 : -1;
  return 0;
};

/**
 * May this desk work with that server? "" when it may, otherwise what to tell the person.
 * `server` is the answer of GET /version, `{ old: true }` for a server too old to answer it, or null when unreachable
 * (sign-in will say so itself).
 */
export const deskProblem = (own, server) => {
  if (!VERSION.test(own || "") || !server) return "";
  if (server.old) return "The server PC runs an older version of this system. Update the server first.";
  if (server.app !== "hrms-server" || !VERSION.test(server.version || "")) return "";
  if (VERSION.test(server.minDeskVersion || "") && compareVersions(own, server.minDeskVersion) < 0) {
    return `This computer runs version ${own}. The server needs ${server.minDeskVersion} or newer. Update this computer.`;
  }
  if (compareVersions(own, server.version) > 0) {
    return `This computer runs version ${own}, newer than the server (${server.version}). Update the server first.`;
  }
  return "";
};

/** Read GET /version. `fetcher` is window.fetch. */
export const readServerVersion = async (base, fetcher) => {
  try {
    const res = await fetcher(`${String(base).replace(/\/+$/, "")}/version`, { cache: "no-store", signal: AbortSignal.timeout(4000) });
    // An older server has no such route and asks for a sign-in instead.
    if (res.status === 401 || res.status === 404) return { old: true };
    return res.ok ? await res.json() : null;
  } catch (e) {
    return null;
  }
};

/** A downloaded update that has not failed to install must be installed before anyone signs in. */
export const mustUpdateFirst = (update) => !!update && ((update.phase === "ready" && !update.message) || update.phase === "installing");

export const sizeText = (bytes) => {
  const mb = (Number(bytes) || 0) / (1024 * 1024);
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.round(mb)} MB`;
};

export const DESK_KINDS = [
  { key: "nsis", label: "Windows" },
  { key: "deb", label: "Linux (.deb)" },
  { key: "appimage", label: "Linux (AppImage)" },
];

/** The kinds of desk installer already known from desks that asked, e.g. ["client/deb"] -> ["deb"]. */
export const seenKinds = (seen) => [...new Set((seen || []).map((s) => String(s).split("/")[1]).filter(Boolean))];

/** Which buttons the server PC's update page offers for a status from the app. */
export const stationSteps = (s) => {
  const idle = !!s && !s.working && !s.denied;
  const newerDownloaded = !!s?.downloaded && VERSION.test(s.downloaded) && compareVersions(s.downloaded, s.current) > 0;
  return {
    check: idle && !s.problem,
    download: idle && !s.problem && !!s.offer?.available && !s.offer.downloaded,
    install: idle && newerDownloaded && !s.install?.reason,
    allow: idle && !!s.deskFilesReady && !s.allowed,
    stop: idle && !!s.allowed,
  };
};
