/**
 * System state for the Super-Admin IT tools (Phase — system administration):
 *  - in-memory registry of devices that have contacted this server (LAN monitor),
 *  - a persisted config file for the cloud/VPS CouchDB sync URL + blocked-device list,
 *  - the server's own LAN IPv4 addresses.
 */
const fs = require("fs");
const path = require("path");
const os = require("os");
const crypto = require("crypto");

// In the data folder, so an update cannot remove the blocked-device list or the sync address (utils/settingsFiles).
const CONFIG_PATH = path.join(require("./paths").appDataBase, "system-config.json");

let config = { cloudSyncUrl: "", blockedDevices: [], cloudLockHash: "" };
try {
  if (fs.existsSync(CONFIG_PATH)) config = { ...config, ...JSON.parse(fs.readFileSync(CONFIG_PATH, "utf8")) };
} catch (e) { /* start with defaults */ }

const save = () => {
  try { fs.writeFileSync(CONFIG_PATH, JSON.stringify(config, null, 2)); } catch (e) { /* ignore */ }
};

const normIp = (ip) => (ip || "").toString().replace("::ffff:", "").replace(/^::1$/, "127.0.0.1").trim();

// ---- Device registry (in-memory; resets on server restart) ----
const devices = new Map();

const recordDevice = (rawIp, { mac, authenticated, user, role } = {}) => {
  const ip = normIp(rawIp);
  if (!ip) return;
  const now = Date.now();
  const d = devices.get(ip) || { ip, firstSeen: now, requests: 0, users: new Map() };
  if (!d.users) d.users = new Map();
  d.lastSeen = now;
  d.requests += 1;
  if (mac) d.mac = mac;
  if (authenticated) {
    d.authenticated = true;
    d.lastAuth = now;
    if (user) {
      d.user = user; // most-recent authenticated user (primary)
      // Track EACH distinct user seen on this device (IP), so multiple people behind one IP — e.g. a
      // client and the server app on the same machine, or several desks behind a NAT — are all visible.
      const u = d.users.get(user) || { user, firstSeen: now, requests: 0 };
      u.lastSeen = now;
      u.lastAuth = now;
      u.requests += 1;
      if (role) u.role = role;
      d.users.set(user, u);
    }
  }
  devices.set(ip, d);
};

const ONLINE_MS = 60 * 1000;          // seen in the last minute
const SESSION_MS = 15 * 60 * 1000;    // authenticated in the last 15 min

const listDevices = () => {
  const now = Date.now();
  return [...devices.values()]
    .map((d) => {
      // Expand each device's per-user sessions, newest-active first.
      const users = [...(d.users?.values() || [])]
        .map((u) => ({
          user: u.user,
          role: u.role || "",
          requests: u.requests,
          firstSeen: u.firstSeen,   // when this user first connected on this device
          lastSeen: u.lastSeen,
          lastAuth: u.lastAuth,     // last authenticated activity
          online: now - (u.lastSeen || 0) < ONLINE_MS,
          loggedIn: now - (u.lastAuth || 0) < SESSION_MS,
        }))
        .sort((a, b) => (b.lastAuth || 0) - (a.lastAuth || 0));
      const activeUsers = users.filter((u) => u.loggedIn);
      return {
        ip: d.ip,
        mac: d.mac || "",
        users,
        loggedInCount: activeUsers.length,
        // Primary user = the most-recently-active logged-in user, else the last authenticated one.
        user: activeUsers[0]?.user || d.user || "",
        requests: d.requests,
        firstSeen: d.firstSeen,     // when this device first contacted the server
        lastSeen: d.lastSeen,
        online: now - d.lastSeen < ONLINE_MS,
        loggedIn: activeUsers.length > 0,
        blocked: config.blockedDevices.includes(d.ip),
      };
    })
    .sort((a, b) => b.lastSeen - a.lastSeen);
};

// ---- Server identity ----
const getServerIps = () => {
  const out = [];
  const ifs = os.networkInterfaces();
  for (const list of Object.values(ifs)) {
    for (const ni of list || []) {
      if (ni.family === "IPv4" && !ni.internal) out.push(ni.address);
    }
  }
  return out;
};

// ---- Access control ----
// Some IPs must NEVER be blockable — the server host itself and loopback. Blocking them would cut the
// server (and therefore every desk) off from the system: an effective shutdown / total lockout. This is
// enforced in BOTH directions: blockDevice() refuses to add them, and isBlocked() ignores them even if a
// stale/hand-edited config somehow lists one (defense in depth).
const LOOPBACK = new Set(["127.0.0.1", "::1", "localhost", ""]);
const isProtectedIp = (rawIp) => {
  const ip = normIp(rawIp);
  if (LOOPBACK.has(ip)) return true;
  try { if (getServerIps().includes(ip)) return true; } catch (e) { /* ignore */ }
  return false;
};

// On load, scrub any protected IP that may have leaked into a previously-saved blocklist.
if (Array.isArray(config.blockedDevices) && config.blockedDevices.some(isProtectedIp)) {
  config.blockedDevices = config.blockedDevices.filter((ip) => !isProtectedIp(ip));
  save();
}

const isBlocked = (rawIp) => {
  const ip = normIp(rawIp);
  if (isProtectedIp(ip)) return false;            // the server host can never be blocked
  return config.blockedDevices.includes(ip);
};
const blockDevice = (rawIp) => {
  const ip = normIp(rawIp);
  if (!ip || isProtectedIp(ip)) return false;     // refuse to restrict the server host / loopback
  if (!config.blockedDevices.includes(ip)) { config.blockedDevices.push(ip); save(); }
  return true;
};
const unblockDevice = (rawIp) => {
  config.blockedDevices = config.blockedDevices.filter((x) => x !== normIp(rawIp));
  save();
};
const blockedList = () => [...config.blockedDevices];

// ---- Cloud sync target ----
// The URL carries the remote CouchDB's own credentials (https://user:pass@host:port), so it is treated
// the same as the Laboratory module's "patient e-mail" secret key (lm/portal/portalSettings.js): the
// first save locks it with a password the Super Admin chooses (only a scrypt hash is kept); after that it
// is write-only from the screen (a blank field keeps the saved value) and the full value is never sent
// back - only cloudUrlHint() (scheme + host, credentials stripped). 5 wrong lock passwords in a row
// refuse every try for 15 minutes.
const CLOUD_LOCK_MAX_TRIES = 5;
const CLOUD_LOCK_BLOCK_MS = 15 * 60 * 1000;
let cloudWrongTries = 0;
let cloudBlockedUntil = 0;

/** "scrypt$<salt hex>$<hash hex>": the only form the lock password is ever stored in. */
const hashLockPassword = (pw) => {
  const salt = crypto.randomBytes(16);
  return `scrypt$${salt.toString("hex")}$${crypto.scryptSync(pw, salt, 64).toString("hex")}`;
};
const checkLockPassword = (pw, stored) => {
  const [kind, saltHex, hashHex] = String(stored || "").split("$");
  if (kind !== "scrypt" || !saltHex || !hashHex || typeof pw !== "string" || !pw) return false;
  const want = Buffer.from(hashHex, "hex");
  const got = crypto.scryptSync(pw, Buffer.from(saltHex, "hex"), want.length);
  return got.length === want.length && crypto.timingSafeEqual(got, want);
};

const getCloudUrl = () => config.cloudSyncUrl || "";
const setCloudUrl = (url) => { config.cloudSyncUrl = (url || "").trim(); save(); };
const cloudLocked = () => !!config.cloudLockHash;
/** Safe to show on screen: scheme + host (+ port), the embedded username/password stripped. */
const cloudUrlHint = () => {
  const u = getCloudUrl();
  if (!u) return "";
  try { const parsed = new URL(u); return `${parsed.protocol}//${parsed.host}`; } catch (e) { return ""; }
};
/** Returns {ok:true} when not locked or `password` opens the lock; otherwise {ok:false, message, blocked?}. */
const unlockCloud = (password) => {
  if (!cloudLocked()) return { ok: true };
  if (Date.now() < cloudBlockedUntil) return { ok: false, blocked: true, message: "Too many wrong passwords. Try again in 15 minutes." };
  if (checkLockPassword(password, config.cloudLockHash)) { cloudWrongTries = 0; return { ok: true }; }
  const given = typeof password === "string" && !!password;
  if (given) { cloudWrongTries += 1; if (cloudWrongTries >= CLOUD_LOCK_MAX_TRIES) { cloudWrongTries = 0; cloudBlockedUntil = Date.now() + CLOUD_LOCK_BLOCK_MS; } }
  return { ok: false, message: given ? "Wrong lock password." : "This setting is locked. Enter the lock password to change it." };
};
const setCloudLock = (newPassword) => { config.cloudLockHash = hashLockPassword(newPassword); save(); };

module.exports = {
  recordDevice, listDevices,
  isBlocked, blockDevice, unblockDevice, blockedList, isProtectedIp,
  getServerIps, getCloudUrl, setCloudUrl, cloudLocked, cloudUrlHint, unlockCloud, setCloudLock,
};
