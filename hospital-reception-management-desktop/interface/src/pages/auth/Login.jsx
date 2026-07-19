import { useState, useEffect, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { AuthShell } from "@/components/auth/AuthShell";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { routePermissions } from "@/conf/routePermissions";

// Four roles → two auth endpoints:
//   Super Admin           -> /admin/login (email)      — top level: users, permissions, system, identity
//   Medical Superintendent
//   Accountant            -> /staff/login (username)   — differentiated server-side by staffRole
//   Receptionist
const ROLE_OPTIONS = [
  { label: "Super Admin", value: "superadmin", icon: "pi pi-shield", auth: "admin" },
  { label: "Medical Supt.", value: "ms", icon: "pi pi-briefcase", auth: "staff" },
  { label: "Accountant", value: "accountant", icon: "pi pi-calculator", auth: "staff" },
  { label: "Receptionist", value: "receptionist", icon: "pi pi-user", auth: "staff" },
];

// Client (reception-desk) builds set VITE_CLIENT_MODE=1. The Super Admin and the Medical Superintendent
// are single users who sign in on the server PC (Super Admin's login targets localhost:8100), so client
// machines expose only the multi-seat desk roles: Accountant and Receptionist.
const CLIENT_MODE = import.meta.env?.VITE_CLIENT_MODE === "1";
const CLIENT_HIDDEN_ROLES = ["superadmin", "ms"];
const VISIBLE_ROLES = CLIENT_MODE ? ROLE_OPTIONS.filter((o) => !CLIENT_HIDDEN_ROLES.includes(o.value)) : ROLE_OPTIONS;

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

export default function Login({ defaultRole = "receptionist" }) {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const navigate = useNavigate();

  const [role, setRole] = useState(CLIENT_MODE && CLIENT_HIDDEN_ROLES.includes(defaultRole) ? "receptionist" : defaultRole);
  const [email, setEmail] = useState("");
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [server, setServer] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [serverStatus, setServerStatus] = useState("idle");
  const [customServer, setCustomServer] = useState(false);
  const [loading, setLoading] = useState(false);

  const isSuper = role === "superadmin";
  const isStaff = !isSuper;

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

  // Staff: prefer the saved server, else auto-detect on the LAN.
  useEffect(() => {
    if (!isStaff) return;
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
  }, [isStaff]);

  const serverStatusUI = {
    detecting: { text: "Scanning the network for the server…", icon: "pi pi-spin pi-spinner", color: "#6b7280" },
    found: { text: "Server found on the network.", icon: "pi pi-check-circle", color: "#16a34a" },
    self: { text: "This machine is the server.", icon: "pi pi-check-circle", color: "#16a34a" },
    saved: { text: "Using the saved server.", icon: "pi pi-history", color: "#2563eb" },
    notfound: { text: "No server found — enter the address manually.", icon: "pi pi-exclamation-triangle", color: "#d97706" },
    idle: null,
  }[serverStatus];

  const handleSubmit = async (e) => {
    e.preventDefault();
    setLoading(true);
    try {
      if (isSuper) {
        const res = await axios.post(`${ADMIN_BASE}/admin/login`, { email, password });
        const d = res?.data || {};
        await window.electronAPI?.saveServerUrl?.(ADMIN_BASE);
        await window.electronAPI?.saveUserData?.({
          role: d.role || "admin",
          isSuperAdmin: d.isSuperAdmin === true,
          id: d._id || d.id || "",
          name: d.name || "",
          email: d.email || email || "",
          token: d.token || "",
        });
        showGlobalToast({ severity: "success", summary: "Welcome", detail: d.message || "Login successful" });
        navigate("/");
        return;
      }

      // Medical Superintendent / Accountant / Receptionist
      const url = normalizeServer(server);
      if (!url) {
        showGlobalToast({ severity: "warn", summary: "Server required", detail: "Enter or detect the server address." });
        setCustomServer(true);
        return;
      }
      await window.electronAPI?.saveServerUrl?.(url);
      const res = await axios.post(`${url}/staff/login`, { username, password });
      const d = res?.data || {};
      const userData = {
        id: d.id || d._id || "",
        token: d.token || "",
        name: d.name || "",
        username: d.username || username || "",
        permissions: d.permissions || {},
        staffRole: d.staffRole || role,
        department: d.department || null,
      };
      await window.electronAPI?.saveUserData?.(userData);
      showGlobalToast({ severity: "success", summary: "Welcome", detail: d.message || "Login successful" });

      const defaultRoute = getDefaultRoute(userData.permissions);
      if (defaultRoute) navigate(defaultRoute);
      else throw new Error("This account has no accessible screens. Ask the Super Admin to grant permissions.");
    } catch (error) {
      const status = error?.response?.status;
      const detail =
        error?.response?.data?.message ||
        (error?.code === "ERR_NETWORK"
          ? "Could not reach the server. Check the address and network."
          : status === 401 ? "Invalid credentials." : error?.message || "Login failed.");
      showGlobalToast({ severity: "error", summary: "Login failed", detail });
    } finally {
      setLoading(false);
    }
  };

  const subtitle = {
    superadmin: "Top-level system administration",
    ms: "Medical Superintendent",
    accountant: "Accounts desk",
    receptionist: "Front desk",
  }[role];

  const autoServer = isStaff && !customServer;

  return (
    <AuthShell title="Sign In" subtitle={subtitle}>
      {/* Role selector — 2×2 grid, no wrapping */}
      <div className="mb-5">
        <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Select your role</div>
        <div className="grid grid-cols-2 gap-2.5">
          {VISIBLE_ROLES.map((opt) => {
            const active = role === opt.value;
            return (
              <button
                key={opt.value}
                type="button"
                onClick={() => setRole(opt.value)}
                className="flex items-center gap-2.5 px-3 py-2.5 rounded-xl border text-sm font-semibold transition-all"
                style={{
                  background: active ? "linear-gradient(135deg, #2563eb, #1e40af)" : "#fff",
                  color: active ? "#fff" : "#475569",
                  borderColor: active ? "transparent" : "#e2e8f0",
                  boxShadow: active ? "0 8px 18px rgba(37,99,235,0.28)" : "none",
                }}
              >
                <span
                  className="flex items-center justify-center h-7 w-7 rounded-lg shrink-0"
                  style={{ background: active ? "rgba(255,255,255,0.2)" : "#eff6ff", color: active ? "#fff" : "#2563eb" }}
                >
                  <i className={opt.icon} />
                </span>
                <span className="truncate">{opt.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      <form onSubmit={handleSubmit} className="flex flex-col gap-4">
        {isStaff && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <label htmlFor="server" className="text-900 font-medium text-sm">Server</label>
              <button
                type="button"
                className="text-xs font-medium"
                style={{ color: "#2563eb" }}
                onClick={() => setCustomServer((v) => !v)}
              >
                {customServer ? "Use auto-detect" : "Enter manually"}
              </button>
            </div>
            <div className="flex gap-2">
              <InputText
                id="server"
                value={server}
                onChange={(e) => setServer(e.target.value)}
                placeholder="http://192.168.1.10:8100"
                className="w-full"
                readOnly={autoServer}
                style={autoServer ? { background: "#f8fafc" } : undefined}
              />
              <Button
                type="button"
                icon={detecting ? "pi pi-spin pi-spinner" : "pi pi-wifi"}
                tooltip="Auto-detect server on the LAN"
                tooltipOptions={{ position: "bottom" }}
                onClick={detect}
                disabled={detecting}
                outlined
              />
            </div>
            {serverStatusUI ? (
              <small className="flex items-center gap-1 mt-1" style={{ color: serverStatusUI.color }}>
                <i className={serverStatusUI.icon} />
                {serverStatusUI.text}
              </small>
            ) : null}
          </div>
        )}

        {/* p-fluid guarantees the credential fields render at identical full width */}
        <div className="p-fluid flex flex-col gap-4">
          {isSuper ? (
            <div>
              <label htmlFor="email" className="block text-900 font-medium text-sm mb-1">Email</label>
              <InputText
                id="email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="Email address"
                autoFocus
                required
              />
            </div>
          ) : (
            <div>
              <label htmlFor="username" className="block text-900 font-medium text-sm mb-1">Username</label>
              <InputText
                id="username"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="Enter username"
                required
              />
            </div>
          )}

          <div>
            <label htmlFor="password" className="block text-900 font-medium text-sm mb-1">Password</label>
            <Password
              inputId="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              feedback={false}
              toggleMask
              placeholder="Enter password"
              required
            />
          </div>
        </div>

        <Button
          type="submit"
          label="Sign In"
          icon="pi pi-sign-in"
          className="w-full mt-1"
          style={{ padding: "0.8rem", fontWeight: 700, fontSize: "0.95rem" }}
          loading={loading}
        />
      </form>

      <div className="mt-6 pt-4 border-t border-gray-100 text-center">
        <p className="text-xs text-gray-400 mb-0 flex items-center justify-center gap-1.5">
          <i className="pi pi-lock" style={{ fontSize: "0.7rem" }} />
          Secure access · Government Hospital OPD &amp; Revenue System
        </p>
        <div className="mt-2 text-center leading-tight">
          <div className="text-xs font-semibold" style={{ color: "#475569" }}>DoonKhav Pvt Ltd</div>
          <div style={{ fontSize: "10px", color: "#94a3b8" }}>Registered in Islamabad · Branch: Kotli</div>
          <button
            type="button"
            onClick={() => window.electronAPI?.openExternal?.("https://msameer.vercel.app")}
            className="mt-1 inline-flex items-center gap-1 transition-colors"
            style={{ fontSize: "10px", color: "#94a3b8" }}
            onMouseEnter={(e) => (e.currentTarget.style.color = "#2563eb")}
            onMouseLeave={(e) => (e.currentTarget.style.color = "#94a3b8")}
            title="Open msameer.vercel.app"
          >
            <i className="pi pi-code" style={{ fontSize: "0.62rem" }} />
            Developed by Muhammad Sameer · msameer.vercel.app
          </button>
        </div>
      </div>
    </AuthShell>
  );
}
