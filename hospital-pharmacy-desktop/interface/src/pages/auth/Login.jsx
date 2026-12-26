import { DOONKHAV_NAME, DOONKHAV_PHONE, DOONKHAV_URL } from "@/components/common/SlipBrandFooter";
import { useState, useEffect, useContext, useMemo, useRef } from "react";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Password } from "primereact/password";
import { Button } from "primereact/button";
import { useNavigate } from "react-router-dom";
import axios from "axios";

import { AuthShell } from "@/components/auth/AuthShell";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { resolveLandingRoute, hasAnyPermission } from "@/conf/routePermissions";
import { clearAuthCache } from "@/utils/auth/authStore";
import { AUTH_CHANGED_EVENT } from "@/providers/SettingsProvider";
import { useDeskUpdate } from "@/features/updates/hooks/useDeskUpdate";
import { DeskUpdatePanel } from "@/features/updates/components/DeskUpdatePanel";

// One login form — the role comes from the credentials, not a selector:
//   • an email  → Super Admin        → /admin/login (localhost)
//   • a username → staff             → /staff/login (the server, over the LAN)
// Staff are differentiated server-side by staffRole (Medical Supt. / Accountant / Receptionist).
const ADMIN_BASE = "http://localhost:8100";
// The stand-alone Laboratory app (build identity from preload appMode). It signs in only the Laboratory Technician (the Super
// Admin uses the Server Station), who reaches the server at the saved/entered address (it is not necessarily this PC).
const IS_LAB_APP = (typeof window !== "undefined" && window.electronAPI?.appMode || "").toLowerCase() === "laboratory";
// The stand-alone Medical Superintendent app: same idea as the Laboratory app, but for the MS (staffRole
// "admin") instead of the lab technician — their own PC over the LAN, not the Server Station.
const IS_MS_APP = (typeof window !== "undefined" && window.electronAPI?.appMode || "").toLowerCase() === "ms";
// The stand-alone Pharmacy app: same idea, but for the Pharmacist (staffRole "pharmacist") — a dedicated
// client at the pharmacy counter, LAN-connected to the server, not the reception desk's own app.
const IS_PHARMACY_APP = (typeof window !== "undefined" && window.electronAPI?.appMode || "").toLowerCase() === "pharmacy";

const normalizeServer = (raw) => {
  let s = (raw || "").trim();
  if (!s) return "";
  if (!/^https?:\/\//i.test(s)) s = "http://" + s;
  return s.replace(/\/+$/g, "");
};

export default function Login() {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const navigate = useNavigate();

  const [identifier, setIdentifier] = useState(""); // username OR email
  // Saved logins: "Save this login on this PC" keeps the username + password (encrypted by the app, this PC only). Typing two
  // or three letters of a saved username lists the matches; picking one fills in the username and password.
  const [saveLogin, setSaveLogin] = useState(false);
  const [canSaveLogin, setCanSaveLogin] = useState(false);   // false where the PC cannot encrypt: passwords are then never saved
  const [suggestions, setSuggestions] = useState([]);
  const [showSuggestions, setShowSuggestions] = useState(false);
  useEffect(() => { (async () => { try { setCanSaveLogin(!!(await window.electronAPI?.savedLogins?.available?.())); } catch { setCanSaveLogin(false); } })(); }, []);
  useEffect(() => {
    let live = true;
    const text = identifier.trim();
    if (text.length < 2) { setSuggestions([]); return undefined; }
    (async () => { try { const names = await window.electronAPI?.savedLogins?.match?.(text); if (live) setSuggestions(Array.isArray(names) ? names.filter((n) => n.toLowerCase() !== text.toLowerCase()) : []); } catch { if (live) setSuggestions([]); } })();
    return () => { live = false; };
  }, [identifier]);
  const pickSaved = async (name) => {
    try {
      const saved = await window.electronAPI?.savedLogins?.password?.(name);
      setIdentifier(name);
      if (saved) { setPassword(saved); setSaveLogin(true); }
    } catch { setIdentifier(name); }
    setShowSuggestions(false);
  };
  const forgetSaved = async (name) => {
    try { await window.electronAPI?.savedLogins?.forget?.(name); } catch { /* ignore */ }
    setSuggestions((list) => list.filter((n) => n !== name));
  };
  const [password, setPassword] = useState("");
  const [server, setServer] = useState("");
  const [detecting, setDetecting] = useState(false);
  const [serverStatus, setServerStatus] = useState("idle");
  const [customServer, setCustomServer] = useState(false); // reveal the server-address editor
  const [showServer, setShowServer] = useState(false);     // whole server section hidden by default
  const [savingServer, setSavingServer] = useState(false);
  const [discovered, setDiscovered] = useState([]); // servers found on the LAN (for the dropdown)
  const [recents, setRecents] = useState(() => { try { return JSON.parse(localStorage.getItem("hms_recent_servers") || "[]"); } catch { return []; } });
  // Set the instant the user picks/saves a server by hand. The LAN auto-scan on mount takes ~1s and can
  // still be in flight at that moment; without this guard its (slower) result lands AFTER the manual
  // choice and silently overwrites it with whatever it found on the network — the save looks successful,
  // but the desk is back on the wrong address moments later.
  const manualServerRef = useRef(false);
  const [loading, setLoading] = useState(false);

  // Desk apps only: is this computer's version right for that server, and is an update waiting?
  const desk = useDeskUpdate(normalizeServer(server));

  const pushRecent = (url) => {
    const list = [url, ...recents.filter((u) => u !== url)].slice(0, 6);
    setRecents(list);
    try { localStorage.setItem("hms_recent_servers", JSON.stringify(list)); } catch { /* ignore */ }
  };

  // Options for the server dropdown: found on the LAN → the current one → recents → this PC.
  const serverOptions = useMemo(() => {
    const seen = new Set();
    const opts = [];
    const add = (url, tag) => {
      const v = normalizeServer(url);
      if (!v || seen.has(v)) return;
      seen.add(v);
      opts.push({ label: tag ? `${v}   ·   ${tag}` : v, value: v });
    };
    discovered.forEach((u) => add(u, "found"));
    if (server) add(server, "current");
    recents.forEach((u) => add(u, "recent"));
    add("http://localhost:8100", "this PC");
    return opts;
  }, [discovered, server, recents]);

  // Lockout after too many failed attempts: { until } epoch-ms. The server host is never locked; a
  // locked desk can unlock instantly by confirming, or wait out the countdown.
  const [lock, setLock] = useState(null);
  const [remaining, setRemaining] = useState(0);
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
    if (!window.confirm("Unlock login now instead of waiting for the timer?")) return;
    setUnlocking(true);
    try {
      await axios.post(`${baseForCurrent()}/login/unlock`, {});
      setLock(null);
      showGlobalToast({ severity: "success", summary: "Unlocked", detail: "You can sign in now." });
    } catch (err) {
      showGlobalToast({ severity: "error", summary: "Unlock failed", detail: err?.response?.data?.message || "Could not unlock." });
    } finally { setUnlocking(false); }
  };

  // Persist the server IP right away so the desk keeps connecting to it without re-entry. The field is
  // hidden by default and only revealed via the toggle; saving collapses it back to the read-only view.
  const saveServer = async () => {
    const url = normalizeServer(server);
    if (!url) {
      showGlobalToast({ severity: "warn", summary: "Enter an address", detail: "Type the server IP address first." });
      return;
    }
    manualServerRef.current = true;   // outranks any LAN auto-scan still in flight from mount
    setSavingServer(true);
    try {
      await window.electronAPI?.saveServerUrl?.(url);
      setServer(url);
      pushRecent(url);
      setServerStatus("saved");
      setCustomServer(false);
      showGlobalToast({ severity: "success", summary: "Server saved", detail: `This desk will connect to ${url}` });
    } catch {
      showGlobalToast({ severity: "error", summary: "Could not save", detail: "Failed to save the server address." });
    } finally {
      setSavingServer(false);
    }
  };

  const detect = async () => {
    setDetecting(true);
    setServerStatus("detecting");
    try {
      // Prefer the multi-server scan (fills the dropdown); fall back to the single-result discovery.
      // When a server is found, remember it so the desk auto-connects on the next launch (zero-config).
      const remember = async (url) => { try { await window.electronAPI?.saveServerUrl?.(url); } catch { /* ignore */ } pushRecent(url); };
      if (window.electronAPI?.discoverServers) {
        const r = await window.electronAPI.discoverServers();
        if (manualServerRef.current) return;   // the user picked/saved one while this scan was running
        const list = r?.servers || [];
        setDiscovered(list);
        if (list.length) { setServer(list[0]); setServerStatus("saved"); await remember(list[0]); }
        else { setServerStatus(r?.self ? "self" : "notfound"); setCustomServer(true); setShowServer(true); }
      } else {
        const res = await window.electronAPI?.discoverServer?.();
        if (manualServerRef.current) return;   // the user picked/saved one while this scan was running
        if (res?.url) {
          setDiscovered([res.url]);
          setServer(res.url);
          setServerStatus("saved");
          await remember(res.url);
        } else {
          setServerStatus("notfound");
          setCustomServer(true); setShowServer(true);
        }
      }
    } catch {
      setServerStatus("notfound");
      setCustomServer(true); setShowServer(true);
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
  //   • MS app  — the Medical Superintendent's own PC; only the MS (staffRole "admin") may sign in.
  const appMode = (window.electronAPI?.appMode || "").toLowerCase();
  const stationIsServer = appMode ? appMode === "server" : (serverStatus === "self" || !server || /localhost|127\.0\.0\.1/i.test(server));
  const labStation = { title: "Laboratory", sub: `Laboratory app · connected to ${normalizeServer(server) || "the server"}`, icon: "pi-flask", fg: "#6d28d9", bg: "#f5f3ff", border: "#ddd6fe", dot: "#7c3aed" };
  const msStation = { title: "Medical Superintendent", sub: `MS app · connected to ${normalizeServer(server) || "the server"}`, icon: "pi-user-edit", fg: "#9d174d", bg: "#fdf2f8", border: "#fbcfe8", dot: "#be185d" };
  const pharmacyStation = { title: "Pharmacy", sub: `Pharmacy app · connected to ${normalizeServer(server) || "the server"}`, icon: "pi-box", fg: "#9a3412", bg: "#fff7ed", border: "#fed7aa", dot: "#ea580c" };
  const station = IS_LAB_APP ? labStation : IS_MS_APP ? msStation : IS_PHARMACY_APP ? pharmacyStation : stationIsServer
    ? { title: "Server Station", sub: "This computer hosts the system & database", icon: "pi-server", fg: "#1e40af", bg: "#eff6ff", border: "#dbe7fb", dot: "#2563eb" }
    : { title: "Reception Desk", sub: `Client · connected to ${normalizeServer(server) || "the server"}`, icon: "pi-desktop", fg: "#15803d", bg: "#f0fdf4", border: "#bbf7d0", dot: "#16a34a" };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (desk.blocked) return;                          // the panel above the button says why
    const id = identifier.trim();
    if (!id || !password) {
      showGlobalToast({ severity: "warn", summary: "Missing details", detail: "Enter your username/email and password." });
      return;
    }
    // The Laboratory app is for the Laboratory Technician only; the Super Admin (email) signs in on the Server Station.
    if (IS_LAB_APP && id.includes("@")) {
      showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "The Super Admin does not sign in to the Laboratory app. Use the Server Station." });
      return;
    }
    // A reception-desk client or the MS app is for staff only — the Super Admin (email) signs in on the Server.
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
          remember: false,   // the app opens at the sign-in screen every time
        });
        // Only when asked: keep this login so it can be picked next time.
        if (saveLogin && canSaveLogin) { try { await window.electronAPI?.savedLogins?.save?.({ username: id, password }); } catch { /* signing in still works */ } }
        clearAuthCache();
        // Settings (fees, patient categories) were fetched before this session existed and 401'd.
        // Tell the provider to load them now, or the registration desk opens with no patient types
        // until the app is reloaded.
        window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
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
      // Superintendent (staffRole "admin") signs in on the Server station or the MS app — never a
      // reception desk, and the MS app accepts no one else.
      const roleOfStaff = d.staffRole || "receptionist";
      if (IS_LAB_APP && roleOfStaff !== "lab_technician") {
        showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "Only the Laboratory Technician signs in to the Laboratory app." });
        return;
      }
      if (IS_MS_APP && roleOfStaff !== "admin") {
        showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "Only the Medical Superintendent signs in to the MS app." });
        return;
      }
      if (IS_PHARMACY_APP && roleOfStaff !== "pharmacist") {
        showGlobalToast({ severity: "warn", summary: "Not allowed here", detail: "Only the Pharmacist signs in to the Pharmacy app." });
        return;
      }
      // The Laboratory app, the MS app and the Pharmacy app are not reception desks: their own rules are the checks above.
      if (!IS_LAB_APP && !IS_MS_APP && !IS_PHARMACY_APP && !stationIsServer && !["receptionist", "accountant"].includes(roleOfStaff)) {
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
        remember: false,   // the app opens at the sign-in screen every time
      };
      await window.electronAPI?.saveUserData?.(userData);
      // Only when asked: keep this login so it can be picked next time.
      if (saveLogin && canSaveLogin) { try { await window.electronAPI?.savedLogins?.save?.({ username: id, password }); } catch { /* signing in still works */ } }
      // The API client caches the signed-in identity for 5 minutes. Without this the NEXT request
      // still carries the PREVIOUS session's token, the server answers 401, and the 401 handler wipes
      // the session and bounces straight back to this screen — a successful login that "doesn't stick".
      clearAuthCache();
      // As above: this session's settings have not been loaded yet.
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
      showGlobalToast({ severity: "success", summary: "Welcome", detail: d.message || "Login successful" });

      // An account with no permissions at all still lands on its role's home (a receptionist gets the
      // registration desk), but say so plainly — actions will be refused by the server until an
      // administrator grants access, and silently showing an inert screen is worse than a warning.
      if (!hasAnyPermission(userData.permissions)) {
        showGlobalToast({
          severity: "warn",
          summary: "No permissions granted",
          detail: "This account has no module access yet. Ask the Super Admin to grant permissions.",
          life: 6000,
        });
      }
      navigate(resolveLandingRoute(userData.permissions, userData.staffRole));
    } catch (error) {
      const status = error?.response?.status;
      // Locked out after too many failed attempts — offer confirm-to-unlock + a countdown.
      if (status === 429) {
        const data = error?.response?.data || {};
        const sec = Number(data.retryAfterSec) || 900;
        setLock({ until: Date.now() + sec * 1000 });
        showGlobalToast({ severity: "warn", summary: "Too many attempts", detail: data.message || "Locked. Confirm to unlock now, or wait for the timer." });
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
        {/* Server address — only a reception desk needs it (the server itself is local). The whole
            section is HIDDEN by default (the desk auto-connects to its saved server); a small toggle
            reveals the current server + the editor to change it. */}
        {!stationIsServer && (
          <div>
            {!showServer ? (
              <button type="button" onClick={() => setShowServer(true)}
                className="flex items-center gap-1.5 text-xs text-gray-500 hover:text-blue-600 transition-colors">
                <i className="pi pi-cog" /> Server settings <i className="pi pi-angle-down" />
              </button>
            ) : !customServer ? (
              <div className="flex items-center gap-2 rounded-lg px-3 py-2" style={{ background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                <i className={serverStatusUI?.icon || "pi pi-server"} style={{ color: serverStatusUI?.color || "#64748b" }} />
                <div className="leading-tight min-w-0">
                  <div className="text-[11px] text-gray-500">Server</div>
                  <div className="text-sm font-semibold truncate" style={{ color: "#0f172a" }}>{normalizeServer(server) || "Not set"}</div>
                </div>
                <Button type="button" label="Change" icon="pi pi-pencil" size="small" text
                  className="ml-auto whitespace-nowrap" onClick={() => setCustomServer(true)} />
                <Button type="button" icon="pi pi-angle-up" size="small" text severity="secondary"
                  tooltip="Hide" tooltipOptions={{ position: "top" }} onClick={() => setShowServer(false)} />
              </div>
            ) : (
              <div className="rounded-lg px-3 py-3" style={{ background: "#f8fafc", border: "1px solid #e2e8f0" }}>
                <div className="text-[11px] font-semibold text-gray-500 mb-1.5">Choose the server</div>
                <div className="flex gap-2">
                  <Dropdown
                    id="server"
                    value={server || null}
                    options={serverOptions}
                    onChange={(e) => setServer(e.value)}
                    editable
                    filter
                    placeholder="Select a server or type its address"
                    emptyMessage="No servers found yet — tap the Wi-Fi button to scan"
                    className="w-full"
                  />
                  <Button
                    type="button"
                    icon={detecting ? "pi pi-spin pi-spinner" : "pi pi-wifi"}
                    tooltip="Scan the network for servers"
                    tooltipOptions={{ position: "bottom" }}
                    onClick={detect}
                    disabled={detecting}
                    outlined
                  />
                </div>
                {serverStatusUI && (
                  <div className="flex items-center gap-2 mt-1.5 text-[11px]" style={{ color: serverStatusUI.color }}>
                    <i className={serverStatusUI.icon} /> {serverStatusUI.text}
                  </div>
                )}
                <div className="flex gap-2 mt-2">
                  <Button type="button" label="Save" icon="pi pi-check" size="small" loading={savingServer} onClick={saveServer} />
                  <Button type="button" label="Cancel" icon="pi pi-times" size="small" text severity="secondary" onClick={() => setCustomServer(false)} />
                </div>
              </div>
            )}
          </div>
        )}

        <div className="p-fluid flex flex-col gap-4">
          <div className="relative">
            <InputText
              id="identifier"
              value={identifier}
              onChange={(e) => { setIdentifier(e.target.value); setShowSuggestions(true); }}
              onFocus={() => setShowSuggestions(true)}
              onBlur={() => setTimeout(() => setShowSuggestions(false), 150)}
              placeholder="Username"
              autoComplete="off"
              autoFocus
              required
            />
            {showSuggestions && suggestions.length > 0 && (
              <ul id="saved-login-list" className="absolute left-0 right-0 z-20 m-0 p-1 list-none rounded-lg shadow-lg" style={{ top: "100%", marginTop: 4, background: "#fff", border: "1px solid #cbd5e1" }}>
                {suggestions.map((name) => (
                  <li key={name} className="flex items-center gap-2 px-3 py-2 rounded cursor-pointer hover:bg-slate-100" onMouseDown={(e) => { e.preventDefault(); pickSaved(name); }}>
                    <i className="pi pi-user text-xs" style={{ color: "#64748b" }} />
                    <span className="flex-1 text-sm">{name}</span>
                    <span className="text-[11px]" style={{ color: "#94a3b8" }}>saved</span>
                    <i className="pi pi-times text-xs" title="Forget this saved login" style={{ color: "#94a3b8" }} onMouseDown={(e) => { e.preventDefault(); e.stopPropagation(); forgetSaved(name); }} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          <Password
            inputId="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            feedback={false}
            toggleMask
            placeholder="Password"
            required
          />
          {canSaveLogin && (
            <label htmlFor="save-login" className="flex items-center gap-2 text-sm cursor-pointer select-none" style={{ color: "#475569" }}>
              <input id="save-login" type="checkbox" checked={saveLogin} onChange={(e) => setSaveLogin(e.target.checked)} style={{ width: 18, height: 18, minWidth: 18, minHeight: 18, flex: "0 0 18px", accentColor: "#2563eb", cursor: "pointer" }} />
              <span className="font-medium">Remember me</span>
            </label>
          )}
        </div>

        {/* Lockout panel — after too many failed attempts. Confirm to unlock now, or wait out the timer. */}
        {lock && (
          <div className="rounded-lg p-3" style={{ background: "#fffbeb", border: "1px solid #fcd34d" }}>
            <div className="flex items-center gap-2 text-sm font-semibold" style={{ color: "#92400e" }}>
              <i className="pi pi-lock" /> Too many attempts — locked
              <span className="ml-auto font-mono text-base" style={{ color: "#b45309" }}>{mmss(remaining)}</span>
            </div>
            <div className="text-[11px] mt-1" style={{ color: "#b45309" }}>Confirm to unlock now, or wait for the timer.</div>
            <div className="flex gap-2 mt-2">
              <Button type="button" label="Unlock" icon="pi pi-lock-open" onClick={handleUnlock} loading={unlocking} className="ml-auto" />
            </div>
          </div>
        )}

        <DeskUpdatePanel desk={desk} />

        <Button
          type="submit"
          label={lock ? `Locked · ${mmss(remaining)}` : "Sign In"}
          icon={lock ? "pi pi-lock" : "pi pi-sign-in"}
          className="w-full mt-1"
          style={{ padding: "0.8rem", fontWeight: 700, fontSize: "0.95rem" }}
          loading={loading}
          disabled={!!lock || desk.blocked}
        />
      </form>

      {/* The vendor, not the individual who wrote it: this is the screen a hospital sees every
          morning, and the name on it should be the company they hold a contract with. */}
      <div className="mt-6 text-center leading-tight">
        <div className="text-xs" style={{ color: "#64748b" }}>Powered by</div>
        <button
          type="button"
          onClick={() => window.electronAPI?.openExternal?.(DOONKHAV_URL)}
          className="inline-flex items-center gap-1 transition-colors"
          style={{ fontSize: "0.8rem", fontWeight: 700, color: "#475569" }}
          onMouseEnter={(e) => (e.currentTarget.style.color = "#2563eb")}
          onMouseLeave={(e) => (e.currentTarget.style.color = "#475569")}
          title="Open doonkhav.com"
          aria-label="DoonKhav Technologies website"
        >
          {DOONKHAV_NAME}
          <i className="pi pi-external-link" style={{ fontSize: "0.65rem" }} />
        </button>
        <div className="text-[11px]" style={{ color: "#94a3b8" }}>{DOONKHAV_PHONE} · doonkhav.com</div>
      </div>
    </AuthShell>
  );
}
