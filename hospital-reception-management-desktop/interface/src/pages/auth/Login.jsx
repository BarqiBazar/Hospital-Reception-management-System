import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { AuthShell } from "@/components/auth/AuthShell";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { routePermissions } from "@/conf/routePermissions";

// One login form — the role comes from the credentials, not a selector:
//   • an email  → Super Admin        → /admin/login (localhost)
//   • a username → staff             → /staff/login (the server, over the LAN)
// Staff are differentiated server-side by staffRole (Medical Supt. / Accountant / Receptionist).
const ADMIN_BASE = "http://localhost:8100";

const normalizeServer = (raw) => {
  let s = (raw || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "http://" + s;
  return s.replace(/\/+$/g, "");
};

const getDefaultRoute = (permissions) => {
  for (const [path, permissionKey] of Object.entries(routePermissions)) {
    if (!permissionKey) continue;
    const [module, action] = permissionKey.split(".");
    if (permissions?.[module]?.[action]) return path;
  }
  return null;
};

export default function Login() {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState(""); // username OR email
  const [password, setPassword] = useState("");
  const [server, setServer] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [serverStatus, setServerStatus] = useState("idle");
  const [customServer, setCustomServer] = useState(false);
  const [loading, setLoading] = useState(false);

  // Lockout after too many failed attempts: { until } epoch-ms. The server host is never locked; a
  // locked desk can unlock instantly with the admin passkey, or wait out the countdown.
  const [lock, setLock] = useState(null);
  const [remaining, setRemaining] = useState(0);
  const [unlockKey, setUnlockKey] = useState("");
  const [unlocking, setUnlocking] = useState(false);

  useEffect(() => {
    if (!lock) { setRemaining(0); return; }
    const tick = () => {
      const rem = Math.max(0, Math.ceil((lock.until - Date.now()) / 1000));
      setRemaining(rem);
      if (rem <= 0) setLock(null); // timer elapsed → allow retrying
    };
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, [lock]);

  const mmss = (s) => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
  const baseForCurrent = () => (identifier.includes("@") ? ADMIN_BASE : (normalizeServer(server) || ADMIN_BASE));

  const handleUnlock = async () => {
    if (!unlockKey) return;
    setUnlocking(true);
    try {
      await axios.post(`${baseForCurrent()}/login/unlock`, { passkey: unlockKey });
      setLock(null); setUnlockKey("");
      showGlobalToast({ severity: "success", summary: "Unlocked", detail: "You can sign in now." });
    } catch (err) {
      showGlobalToast({ severity: "error", summary: "Unlock failed", detail: err?.response?.data?.message || "Could not unlock." });
    } finally { setUnlocking(false); }
  };

  const detect = async () => {
    setDetecting(true);
    setServerStatus("detecting");
    try {
      const res = await window.electronAPI?.discoverServer?.();
      if (res?.url) {
        setServer(res.url);
        setServerStatus(res.self ? "self" : "found");
      } else {
        setServerStatus("notfound");
        setCustomServer(true);
      }
    } catch {
      setServerStatus("notfound");
      setCustomServer(true);
    } finally {
      setDetecting(false);
    }
  };

  // Prefer the saved server, else auto-detect on the LAN. (A Super Admin on the server PC just detects
  // "this machine" and can ignore the field — their email login always targets localhost.)
  useEffect(() => {
    (async () => {
      try {
        const saved = await window.electronAPI?.getServerUrl?.();
        if (saved) {
          setServer(saved);
          setServerStatus("saved");
          return;
        }
      } catch { /* ignore */ }
      detect();
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const serverStatusUI = {
    detecting: { text: "Scanning the network for the server…", icon: "pi pi-spin pi-spinner", color: "#6b7280" },
    found: { text: "Server found on the network.", icon: "pi pi-check-circle", color: "#16a34a" },
    self: { text: "This machine is the server.", icon: "pi pi-check-circle", color: "#16a34a" },
    saved: { text: "Using the saved server.", icon: "pi pi-history", color: "#2563eb" },
    notfound: { text: "No server found — enter the address manually.", icon: "pi pi-exclamation-triangle", color: "#d97706" },
    idle: null,
  }[serverStatus];

  // Which station is this? Determined by the BUILD (preload appMode), not the URL — so the Server and a
  // Reception Desk are told apart even when both run on the same machine during testing.
  //   • Server  — hosts the backend + database; ALL roles may sign in here (Super Admin, MS, Accountant, Receptionist).
  //   • Client  — a reception desk; only Receptionist / Accountant may sign in (kept private, enforced at login).
  const appMode = (window.electronAPI?.appMode || "").toLowerCase();
  const stationIsServer = appMode ? appMode === "server" : (serverStatus === "self" || !server || /localhost|127\.0\.0\.1/i.test(server));
  const station = stationIsServer
    ? { title: "Server Station", sub: "This computer hosts the system & database", icon: "pi-server", fg: "#1e40af", bg: "#eff6ff", border: "#dbe7fb", dot: "#2563eb" }
    : { title: "Reception Desk", sub: `Client · connected to ${normalizeServer(server) || "the server"}`, icon: "pi-desktop", fg: "#15803d", bg: "#f0fdf4", border: "#bbf7d0", dot: "#16a34a" };

  const handleSubmit = async (e) => {
    e.preventDefault();
    const id = identifier.trim();
    if (!id || !password) {
      showGlobalToast({ severity: "warn", summary: "Missing details", detail: "Enter your username/email and password." });
      return;
    }
    // A reception-desk client is for staff only — the Super Admin (email) signs in on the Server.
    if (!stationIsServer && id.includes("@")) {
      showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "Super Admin sign-in is only available on the Server station." });
      return;
    }
    setLoading(true);
    try {
      // Email → Super Admin (always on the server PC / localhost).
      if (id.includes("@")) {
        const res = await axios.post(`${ADMIN_BASE}/admin/login`, { email: id, password });
        const d = res?.data || {};
        await window.electronAPI?.saveServerUrl?.(ADMIN_BASE);
        await window.electronAPI?.saveUserData?.({
          role: d.role || "admin",
          isSuperAdmin: d.isSuperAdmin === true,
          id: d._id || d.id || "",
          name: d.name || "",
          email: d.email || id || "",
          token: d.token || "",
        });
        showGlobalToast({ severity: "success", summary: "Welcome", detail: d.message || "Login successful" });
        navigate("/");
        return;
      }

      // Username → staff (Medical Superintendent / Accountant / Receptionist), over the LAN server.
      const url = normalizeServer(server) || ADMIN_BASE;
      await window.electronAPI?.saveServerUrl?.(url);
      const res = await axios.post(`${url}/staff/login`, { username: id, password });
      const d = res?.data || {};
      // On a reception desk (client), only Receptionist / Accountant may sign in. The Medical
      // Superintendent (staffRole "admin") is restricted to the Server station.
      const roleOfStaff = d.staffRole || "receptionist";
      if (!stationIsServer && !["receptionist", "accountant"].includes(roleOfStaff)) {
        showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "Only Receptionist and Accountant sign in on a reception desk." });
        return;
      }
      const userData = {
        id: d.id || d._id || "",
        token: d.token || "",
        name: d.name || "",
        username: d.username || id || "",
        permissions: d.permissions || {},
        staffRole: d.staffRole || "receptionist",
        // OPD desk type for receptionists: general | emergency | specialist.
        opdType: d.opdType || "",
        department: d.department || null,
        allowedOpds: Array.isArray(d.allowedOpds) ? d.allowedOpds : [],
        defaultCategory: d.defaultCategory || null,
      };
      await window.electronAPI?.saveUserData?.(userData);
      showGlobalToast({ severity: "success", summary: "Welcome", detail: d.message || "Login successful" });

      const defaultRoute = getDefaultRoute(userData.permissions);
      if (defaultRoute) navigate(defaultRoute);
      else throw new Error("This account has no accessible screens. Ask the Super Admin to grant permissions.");
    } catch (error) {
      const status = error?.response?.status;
      // Locked out after too many failed attempts — offer passkey-unlock + a countdown.
      if (status === 429) {
        const data = error?.response?.data || {};
        const sec = Number(data.retryAfterSec) || 900;
        setLock({ until: Date.now() + sec * 1000 });
        showGlobalToast({ severity: "warn", summary: "Too many attempts", detail: data.message || "Locked. Enter the admin passkey or wait for the timer." });
        return;
      }
      const detail =
        error?.response?.data?.message ||
        (error?.code === "ERR_NETWORK"
          ? "Could not reach the server. Check the address and network."
          : status === 401 ? "Invalid username/email or password." : error?.message || "Login failed.");
      showGlobalToast({ severity: "error", summary: "Login failed", detail });
    } finally {
      setLoading(false);
    }
  };

  return (
    <AuthShell>
      {/* Station badge — the one identifier we keep: Server vs Reception Desk. */}
      <div className="mb-4 rounded-lg px-3 py-2 flex items-center gap-2.5" style={{ background: station.bg, border: `1px solid ${station.border}` }}>
        <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0" style={{ background: station.dot, color: "#fff" }}>
          <i className={`pi ${station.icon}`} />
        </span>
        <div className="leading-tight min-w-0">
          <div className="text-sm font-bold" style={{ color: station.fg }}>{station.title}</div>
          <div className="text-[11px] text-gray-500 truncate">{station.sub}</div>
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {/* Server address — only a reception desk needs it (the server itself is local). */}
        {!stationIsServer && (
          <div>
            <div className="flex gap-2">
              <InputText
                id="server"
                value={server}
                onChange={(e) => setServer(e.target.value)}
                placeholder="Server address"
                className="w-full"
              />
              <Button
                type="button"
                icon={detecting ? "pi pi-spin pi-spinner" : "pi pi-wifi"}
                tooltip="Find server automatically"
                tooltipOptions={{ position: "bottom" }}
                onClick={detect}
                disabled={detecting}
                outlined
              />
            </div>
          </div>
        )}

        <div className="p-fluid flex flex-col gap-4">
          <InputText
            id="identifier"
            value={identifier}
            onChange={(e) => setIdentifier(e.target.value)}
            placeholder="Username"
            autoFocus
            required
          />
          <Password
            inputId="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            feedback={false}
            toggleMask
            placeholder="Password"
            required
          />
        </div>

        {/* Lockout panel — after too many failed attempts. Passkey unlock OR wait out the timer. */}
        {lock && (
          <div className="rounded-lg p-3" style={{ background: "#fffbeb", border: "1px solid #fcd34d" }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "#92400e" }}>
              <i className="pi pi-lock" /> Too many attempts — locked
              <span className="ml-auto font-mono text-base" style={{ color: "#b45309" }}>{mmss(remaining)}</span>
            </div>
            <div className="text-[11px] mt-1" style={{ color: "#b45309" }}>Enter the admin passkey to unlock now, or wait for the timer.</div>
            <div className="flex gap-2 mt-2">
              <Password
                value={unlockKey}
                onChange={(e) => setUnlockKey(e.target.value)}
                feedback={false}
                toggleMask
                placeholder="Admin passkey"
                className="flex-1"
                inputClassName="w-full"
                onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleUnlock(); } }}
              />
              <Button type="button" label="Unlock" icon="pi pi-lock-open" onClick={handleUnlock} loading={unlocking} disabled={!unlockKey} />
            </div>
          </div>
        )}

        <Button
          type="submit"
          label={lock ? `Locked · ${mmss(remaining)}` : "Sign In"}
          icon={lock ? "pi pi-lock" : "pi pi-sign-in"}
          className="w-full mt-1"
          style={{ padding: "0.8rem", fontWeight: 700, fontSize: "0.95rem" }}
          loading={loading}
          disabled={!!lock}
        />
      </form>

      <div className="mt-6 text-center leading-tight">
        <span className="text-xs font-semibold" style={{ color: "#475569" }}>DoonKhav Pvt Ltd</span>
        <button
          type="button"
          onClick={() => window.electronAPI?.openExternal?.("https://msameer.vercel.app")}
          className="ml-2 inline-flex items-center justify-center transition-colors align-middle"
          style={{ fontSize: "12px", fontWeight: 700, fontFamily: "monospace", color: "#94a3b8", letterSpacing: "0.05em" }}
          onMouseEnter={(e) => (e.currentTarget.style.color = "#2563eb")}
          onMouseLeave={(e) => (e.currentTarget.style.color = "#94a3b8")}
          title="Open msameer.vercel.app"
          aria-label="Developer website"
        >
          &lt;/&gt;
        </button>
      </div>
    </AuthShell>
  );
}
