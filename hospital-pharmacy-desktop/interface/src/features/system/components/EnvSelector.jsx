import { useState, useEffect, useContext, useRef } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { systemApi } from "../api/systemApi";

const ENVS = [
  { key: "local", label: "Local", icon: "pi pi-desktop", color: "#1e40af", bg: "#eff6ff", border: "#93c5fd",
    hint: "This machine only · no sync" },
  { key: "production", label: "Production", icon: "pi pi-cloud", color: "#15803d", bg: "#f0fdf4", border: "#86efac",
    hint: "Syncs to Production · real data" },
];

const Dot = ({ state }) => (
  <span className="inline-block rounded-full shrink-0"
    style={{ width: 8, height: 8, background: state === true ? "#16a34a" : state === false ? "#dc2626" : "#cbd5e1" }} />
);
const health = (h) => {
  if (!h) return { txt: "checking…", state: null };
  if (!h.configured) return { txt: "not set", state: null };
  if (h.reachable === true) return { txt: "working", state: true };
  if (h.reachable === false) return { txt: "unreachable", state: false };
  return { txt: "—", state: null };
};

/**
 * Compact environment selector + database tools. Pick Local / Production, see live target health, and
 * reset the local database. The destructive actions are gated behind a plain confirmation Dialog. The
 * pending action lives in a ref so the dialog's own visibility state never has to carry a function.
 */
export const EnvSelector = ({ onChanged }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [cfg, setCfg] = useState(null);
  const [hp, setHp] = useState(null);
  const [choice, setChoice] = useState(null);
  const [awaitingRestart, setAwaitingRestart] = useState(false);
  const pollRef = useRef(null);

  // Confirmation gate: `gate` holds only display data (title/message/…); the action is kept in a ref.
  const [gate, setGate] = useState(null);
  const [gBusy, setGBusy] = useState(false);
  const [gErr, setGErr] = useState("");
  const actionRef = useRef(null);

  const isServer = typeof window !== "undefined" && window.electronAPI?.appMode === "server";

  const loadCfg = async () => { try { const c = await systemApi.getEnvConfig(); setCfg(c); setChoice((p) => p || c.selected || c.active); } catch { /* keep */ } };
  const loadHealth = async () => { try { setHp(await systemApi.getEnvHealth()); } catch { /* keep */ } };
  useEffect(() => {
    loadCfg(); loadHealth();
    pollRef.current = setInterval(loadHealth, 8000);
    return () => clearInterval(pollRef.current);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const active = cfg?.active;
  const targets = cfg?.targets || {};
  const dirty = choice && active && choice !== active;

  // --- Confirmation gate plumbing ---
  const openGate = (opts, run) => { actionRef.current = run; setGErr(""); setGate(opts); };
  const closeGate = () => { if (!gBusy) { setGate(null); actionRef.current = null; } };
  const submitGate = async () => {
    const run = actionRef.current;
    if (!run) return;
    setGBusy(true); setGErr("");
    try { await run(); setGate(null); actionRef.current = null; }
    catch (e) { setGErr(e?.response?.data?.message || e?.message || "Action failed"); }
    finally { setGBusy(false); }
  };

  const doApply = () => openGate(
    { title: `Switch to ${choice}`, confirm: "Apply", danger: false, icon: "pi pi-sync",
      msg: `Switch this machine from “${active}” to “${choice}”. ${choice === "local" ? "Sync turns off." : "Syncs with Production CouchDB after restart."}` },
    async () => {
      const r = await systemApi.setEnv(choice);
      await loadCfg();
      if (r.restartRequired) { setAwaitingRestart(true); showGlobalToast({ severity: "success", summary: "Environment set", detail: `Restart to switch to ${choice}.`, life: 4000 }); }
      else showGlobalToast({ severity: "info", summary: "No change", detail: r.message, life: 3000 });
      onChanged?.();
    });

  const doReset = () => openGate(
    { title: "Reset database", confirm: "Reset everything", danger: true, icon: "pi pi-trash",
      msg: "Wipes all data on this machine. Only default accounts remain. This cannot be undone." },
    async () => {
      const r = await systemApi.resetLocal();
      showGlobalToast({ severity: "success", summary: "Reset complete", detail: "Defaults restored — signing out…", life: 3000 });
      setTimeout(() => { try { window.location.reload(); } catch { /* noop */ } }, 1600);
      return r;
    });

  const restartNow = async () => {
    try { await window.electronAPI?.relaunchApp?.(); }
    catch { showGlobalToast({ severity: "warn", summary: "Restart", detail: "Please close and reopen the app.", life: 4000 }); }
  };

  return (
    <div className="space-y-3">
      {/* Environment cards — compact */}
      <div className="grid grid-cols-2 gap-2">
        {ENVS.map((e) => {
          const on = choice === e.key;
          const isActive = active === e.key;
          const t = targets[e.key] || {};
          const configured = e.key === "local" ? true : t.configured;
          const h = health(e.key === "local" ? { configured: true, reachable: true } : hp?.[e.key]);
          const disabled = !configured;
          return (
            <button key={e.key} type="button" disabled={disabled}
              onClick={() => { setChoice(e.key); setAwaitingRestart(false); }}
              className="text-left rounded-lg p-2.5 transition-all relative"
              style={{ background: on ? e.bg : "#fff", border: `1.5px solid ${on ? e.border : "#e5e7eb"}`,
                opacity: disabled ? 0.5 : 1, cursor: disabled ? "not-allowed" : "pointer" }}>
              <div className="flex items-center gap-2">
                <span className="flex items-center justify-center h-7 w-7 rounded-md shrink-0"
                  style={{ background: on ? e.color : "#f1f5f9", color: on ? "#fff" : "#64748b" }}>
                  <i className={e.icon} style={{ fontSize: "0.85rem" }} />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1">
                    <span className="font-bold text-sm truncate" style={{ color: on ? e.color : "#334155" }}>{e.label}</span>
                    {isActive && <span className="text-[9px] font-bold px-1 rounded" style={{ background: "#16a34a", color: "#fff" }}>ACTIVE</span>}
                  </div>
                  <div className="flex items-center gap-1 text-[10px]">
                    <Dot state={h.state} />
                    <span style={{ color: h.state === false ? "#dc2626" : "#64748b" }}>{h.txt}</span>
                  </div>
                </div>
              </div>
              <div className="text-[10px] text-gray-400 mt-1.5 leading-tight truncate" title={e.key !== "local" && t.url ? t.url : e.hint}>
                {e.key !== "local" && t.url ? t.url : e.hint}
              </div>
            </button>
          );
        })}
      </div>

      {/* Apply / restart — slim inline bar */}
      {(dirty || awaitingRestart) && (
        <div className="rounded-lg px-3 py-2 flex flex-wrap items-center gap-2 text-xs" style={{ background: "#fffbeb", border: "1px solid #fcd34d" }}>
          <i className="pi pi-exclamation-triangle text-[0.8rem]" style={{ color: "#b45309" }} />
          {!awaitingRestart ? (
            <>
              <span className="text-amber-800">Running as <strong>{active}</strong> → switch to <strong>{choice}</strong>?</span>
              <Button label="Apply" icon="pi pi-check" className="ml-auto" size="small" onClick={doApply} />
            </>
          ) : (
            <>
              <span className="text-amber-800">Saved. Restart to run as <strong>{cfg?.selected}</strong>.</span>
              {isServer
                ? <Button label="Restart now" icon="pi pi-refresh" className="ml-auto" size="small" severity="warning" onClick={restartNow} />
                : <span className="ml-auto text-amber-700">Restart the <strong>server</strong> app.</span>}
            </>
          )}
        </div>
      )}

      {/* Tools strip — reset, compact */}
      <div className="rounded-lg border p-2.5 flex flex-wrap items-center gap-2" style={{ borderColor: "#e5e7eb" }}>
        <Button label="Reset to defaults" icon="pi pi-trash" size="small" text severity="danger"
          disabled={active === "production"} onClick={doReset}
          tooltip={active === "production" ? "Disabled in Production" : "Wipe all data, keep only default accounts"} tooltipOptions={{ position: "top" }} />
      </div>

      {/* ===== Confirmation dialog ===== */}
      <Dialog visible={!!gate} modal dismissableMask style={{ width: "23rem" }} appendTo={typeof document !== "undefined" ? document.body : undefined}
        onHide={closeGate}
        header={<span className="flex items-center gap-2 text-base"><i className={gate?.icon || "pi pi-question-circle"} style={{ color: gate?.danger ? "#dc2626" : "#2563eb" }} />{gate?.title || "Confirm"}</span>}
        footer={
          <div className="flex justify-end gap-2">
            <Button label="Cancel" text size="small" onClick={closeGate} disabled={gBusy} />
            <Button label={gate?.confirm || "Confirm"} icon="pi pi-check" size="small" severity={gate?.danger ? "danger" : "primary"}
              loading={gBusy} onClick={submitGate} />
          </div>
        }>
        <p className="text-sm text-gray-600 mb-1">{gate?.msg}</p>
        {gErr && <div className="text-xs text-red-600 mt-2 flex items-center gap-1"><i className="pi pi-times-circle text-[0.7rem]" />{gErr}</div>}
      </Dialog>
    </div>
  );
};
