import { useState, useEffect, useContext } from "react";
import { Calendar } from "primereact/calendar";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Dropdown } from "primereact/dropdown";
import { InputSwitch } from "primereact/inputswitch";
import { Dialog } from "primereact/dialog";
import { ProgressBar } from "primereact/progressbar";
import { useFeeReport } from "../hooks/useFeeReport";
import { useClosing } from "../hooks/useClosing";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printHTML } from "@/utils/printReceipt";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(
    Number(n) || 0
  );

const toISODate = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const fmtWhen = (iso) => { if (!iso) return ""; try { return new Date(iso).toLocaleString(); } catch { return iso; } };
const HAS_VAR = (v) => Math.abs(v) >= 0.5;

/** Why the desk cash differs from the system. */
const REASONS = [
  { code: "deposited", label: "Handed over / deposited", severity: "info",      settledDefault: true,  hint: "Cash taken from the desk and given to the admin or bank — explains a lower count." },
  { code: "expense",   label: "Paid a desk expense",     severity: "info",      settledDefault: true,  hint: "Petty cash spent from the desk." },
  { code: "shortage",  label: "Shortage — to recover",   severity: "danger",    settledDefault: false, hint: "Cash missing; to be recovered from the receptionist." },
  { code: "waived",    label: "Shortage — waived",       severity: "warning",   settledDefault: true,  hint: "Missing cash approved as a write-off." },
  { code: "excess",    label: "Excess / extra cash",     severity: "warning",   settledDefault: true,  hint: "More cash counted than the system recorded." },
  { code: "other",     label: "Other (see note)",        severity: "secondary", settledDefault: false, hint: "Describe in the note." },
];
const reasonByCode = (c) => REASONS.find((r) => r.code === c);

const downloadCsv = (filename, rows) => {
  const csv = rows.map((r) => r.map((c) => `"${`${c ?? ""}`.replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url; a.download = filename; a.click();
  URL.revokeObjectURL(url);
};

/**
 * Accountant daily cash closing — simple one-by-one workflow.
 * Left: a card per receptionist desk. Enter the counted cash, explain any difference, and SAVE that
 * desk. Do them one at a time. Right: the day summary + progress. When every desk is confirmed, the
 * accountant clicks Close Day. If that is before the MS-set closing time, a reason is required.
 */
export const Reconciliation = () => {
  const { getFeeReport, isLoading } = useFeeReport();
  const { getClosing, saveClosing, isSaving } = useClosing();
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const closingTime = /^([01]\d|2[0-3]):([0-5]\d)$/.test(settings?.closingTime || "") ? settings.closingTime : "18:00";

  const [date, setDate] = useState(new Date());
  const [report, setReport] = useState(null);
  const [counted, setCounted] = useState({});
  const [meta, setMeta] = useState({});         // key -> { reasonCode, reasonNote, settled }
  const [confirmed, setConfirmed] = useState({}); // key -> bool
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(null);
  const [earlyOpen, setEarlyOpen] = useState(false);
  const [earlyReason, setEarlyReason] = useState("");

  const load = async () => {
    const iso = toISODate(date || new Date());
    const [data, closing] = await Promise.all([getFeeReport(iso, iso), getClosing(iso)]);
    setReport(data);
    const cmap = {}, mmap = {}, fmap = {};
    (closing?.lines || []).forEach((l) => {
      cmap[l.key] = l.countedCash;
      mmap[l.key] = { reasonCode: l.reasonCode || "", reasonNote: l.reasonNote || "", settled: l.settled ?? true };
      fmap[l.key] = !!l.confirmed;
    });
    setCounted(cmap); setMeta(mmap); setConfirmed(fmap);
    setNotes(closing?.notes || "");
    setSaved(closing || null);
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  const rows = report?.byReceptionist || [];
  const t = report?.totals || { cash: 0, digital: 0, program: 0, revenue: 0, visits: 0 };

  const varianceOf = (r) => (Number(counted[r.key]) || 0) - (Number(r.cash) || 0);
  const totalCounted = rows.reduce((s, r) => s + (Number(counted[r.key]) || 0), 0);
  const totalVariance = totalCounted - (Number(t.cash) || 0);
  const balanced = !HAS_VAR(totalVariance);

  const shortTotal = rows.reduce((s, r) => { const v = varianceOf(r); return s + (v < 0 ? -v : 0); }, 0);
  const excessTotal = rows.reduce((s, r) => { const v = varianceOf(r); return s + (v > 0 ? v : 0); }, 0);
  const unresolvedTotal = rows.reduce((s, r) => {
    const v = varianceOf(r);
    return HAS_VAR(v) && !meta[r.key]?.settled ? s + Math.abs(v) : s;
  }, 0);

  const confirmedCount = rows.filter((r) => confirmed[r.key]).length;
  const allConfirmed = rows.length > 0 && confirmedCount === rows.length;
  const isClosed = saved?.status === "closed";

  // Is it before the official closing time (only meaningful when closing *today*)?
  const iso = toISODate(date || new Date());
  const isToday = iso === toISODate(new Date());
  const closeHM = (() => { const [h, m] = closingTime.split(":").map(Number); return h * 60 + m; })();
  const nowHM = () => { const d = new Date(); return d.getHours() * 60 + d.getMinutes(); };
  const beforeOfficial = isToday && nowHM() < closeHM;

  const setMetaFor = (key, patch) =>
    setMeta((prev) => ({ ...prev, [key]: { reasonCode: "", reasonNote: "", settled: false, ...prev[key], ...patch } }));
  const fillRow = (r) => setCounted((prev) => ({ ...prev, [r.key]: Number(r.cash) || 0 }));

  // Persist the whole day (used by every per-desk save and by close/reopen).
  const persist = async ({ close = false, reopen = false, earlyClose = false, earlyReasonText = "", confirmedMap = confirmed } = {}) => {
    const payload = {
      date: iso,
      lines: rows.map((r) => {
        const v = varianceOf(r);
        const m = meta[r.key] || {};
        return {
          key: r.key, name: r.name, visits: r.count,
          systemCash: Number(r.cash) || 0,
          countedCash: Number(counted[r.key]) || 0,
          reasonCode: HAS_VAR(v) ? m.reasonCode || "" : "",
          reasonNote: m.reasonNote || "",
          settled: HAS_VAR(v) ? !!m.settled : true,
          confirmed: !!confirmedMap[r.key],
        };
      }),
      digital: t.digital, program: t.program, visits: t.visits,
      notes, close, reopen, earlyClose, earlyReason: earlyReasonText, closingTime,
    };
    const res = await saveClosing(payload);
    setSaved(res?.closing || null);
    return res;
  };

  const missingReason = (r) => {
    const v = varianceOf(r);
    const m = meta[r.key] || {};
    if (!HAS_VAR(v)) return false;
    if (!m.reasonCode) return true;
    if (m.reasonCode === "other" && !m.reasonNote?.trim()) return true;
    return false;
  };

  const confirmDesk = async (r) => {
    if (isClosed) return;
    if (missingReason(r)) {
      showGlobalToast({ severity: "warn", summary: "Add a reason", detail: `Explain the cash difference for ${r.name} first.`, life: 3500 });
      return;
    }
    const next = { ...confirmed, [r.key]: true };
    setConfirmed(next);
    try {
      await persist({ confirmedMap: next });
      showGlobalToast({ severity: "success", summary: "Saved", detail: `${r.name} confirmed.`, life: 2000 });
    } catch (e) {
      setConfirmed(confirmed);
      showGlobalToast({ severity: "error", summary: "Save failed", detail: e?.response?.data?.message || "Could not save this desk", life: 3500 });
    }
  };

  const editDesk = async (r) => {
    const next = { ...confirmed, [r.key]: false };
    setConfirmed(next);
    persist({ confirmedMap: next }).catch(() => {});
  };

  const closeDay = () => {
    if (!allConfirmed) {
      showGlobalToast({ severity: "warn", summary: "Not ready", detail: "Save every desk before closing the day.", life: 3500 });
      return;
    }
    if (beforeOfficial) { setEarlyReason(""); setEarlyOpen(true); return; }
    doClose(false, "");
  };

  const doClose = async (early, reason) => {
    try {
      await persist({ close: true, earlyClose: early, earlyReasonText: reason });
      setEarlyOpen(false);
      showGlobalToast({ severity: "success", summary: "Day closed", detail: `Closing for ${iso} finalised.`, life: 3000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Close failed", detail: e?.response?.data?.message || "Could not close the day", life: 3500 });
    }
  };

  const reopenDay = async () => {
    try {
      await persist({ reopen: true });
      showGlobalToast({ severity: "info", summary: "Reopened", detail: "The day is open again for edits.", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not reopen", life: 3500 });
    }
  };

  const exportCsv = () => {
    const header = ["Receptionist", "Visits", "System Cash", "Counted Cash", "Variance", "Reason", "Status", "Note", "Confirmed"];
    const body = rows.map((r) => {
      const v = varianceOf(r); const m = meta[r.key] || {};
      return [r.name, r.count, r.cash, Number(counted[r.key]) || 0, v,
        HAS_VAR(v) ? (reasonByCode(m.reasonCode)?.label || "—") : "Balanced",
        HAS_VAR(v) ? (m.settled ? "Resolved" : "Pending") : "—",
        m.reasonNote || "", confirmed[r.key] ? "Yes" : "No"];
    });
    downloadCsv(`daily-closing-${iso}.csv`, [header, ...body, ["TOTAL", t.visits, t.cash, totalCounted, totalVariance, "", "", "", ""]]);
  };

  const printClosing = () => {
    const money = (n) => pkr(n);
    const line = (r) => {
      const v = varianceOf(r); const m = meta[r.key] || {};
      const reason = HAS_VAR(v) ? (reasonByCode(m.reasonCode)?.label || "—") : "Balanced";
      const status = HAS_VAR(v) ? (m.settled ? "Resolved" : "Pending") : "";
      const vColor = !HAS_VAR(v) ? "#16a34a" : v < 0 ? "#dc2626" : "#b45309";
      return `<tr>
        <td style="padding:6px 8px;border:1px solid #ddd">${r.name}</td>
        <td style="padding:6px 8px;border:1px solid #ddd;text-align:center">${r.count}</td>
        <td style="padding:6px 8px;border:1px solid #ddd;text-align:right">${money(r.cash)}</td>
        <td style="padding:6px 8px;border:1px solid #ddd;text-align:right">${money(Number(counted[r.key]) || 0)}</td>
        <td style="padding:6px 8px;border:1px solid #ddd;text-align:right;color:${vColor};font-weight:600">${money(v)}</td>
        <td style="padding:6px 8px;border:1px solid #ddd">${reason}${m.reasonNote ? ` — ${m.reasonNote}` : ""}</td>
        <td style="padding:6px 8px;border:1px solid #ddd;text-align:center">${status}</td>
      </tr>`;
    };
    const html = `
      <div style="font-family:Inter,Arial,sans-serif;color:#111;max-width:760px;margin:0 auto">
        <div style="text-align:center;border-bottom:2px solid #111;padding-bottom:8px;margin-bottom:14px">
          <div style="font-size:20px;font-weight:800">Daily Cash Closing</div>
          <div style="font-size:13px;color:#555">DHQ Hospital — ${new Date(iso).toDateString()}</div>
          ${isClosed ? `<div style="font-size:12px;color:#555">Closed by ${saved.closedBy?.name || "—"} at ${fmtWhen(saved.closedAt)}${saved.earlyClose ? ` · Early (official ${saved.closingTime || closingTime}) — ${saved.earlyReason || ""}` : ""}</div>` : ""}
        </div>
        <table style="width:100%;border-collapse:collapse;font-size:12.5px">
          <thead><tr style="background:#f3f4f6">
            <th style="padding:6px 8px;border:1px solid #ddd;text-align:left">Receptionist</th>
            <th style="padding:6px 8px;border:1px solid #ddd">Visits</th>
            <th style="padding:6px 8px;border:1px solid #ddd;text-align:right">System</th>
            <th style="padding:6px 8px;border:1px solid #ddd;text-align:right">Counted</th>
            <th style="padding:6px 8px;border:1px solid #ddd;text-align:right">Variance</th>
            <th style="padding:6px 8px;border:1px solid #ddd;text-align:left">Reason</th>
            <th style="padding:6px 8px;border:1px solid #ddd">Status</th>
          </tr></thead>
          <tbody>${rows.map(line).join("")}</tbody>
          <tfoot><tr style="font-weight:700;background:#f9fafb">
            <td style="padding:6px 8px;border:1px solid #ddd">TOTAL</td>
            <td style="padding:6px 8px;border:1px solid #ddd;text-align:center">${t.visits}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;text-align:right">${money(t.cash)}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;text-align:right">${money(totalCounted)}</td>
            <td style="padding:6px 8px;border:1px solid #ddd;text-align:right">${money(totalVariance)}</td>
            <td style="padding:6px 8px;border:1px solid #ddd" colspan="2"></td>
          </tr></tfoot>
        </table>
        <div style="margin-top:12px;font-size:12.5px;line-height:1.7">
          <div>Digital / Bank: <b>${money(t.digital)}</b> · Health Card (non-cash): <b>${money(t.program)}</b></div>
          <div>Total short: <b style="color:#dc2626">${money(shortTotal)}</b> · Total excess: <b style="color:#b45309">${money(excessTotal)}</b> · Unresolved: <b>${money(unresolvedTotal)}</b></div>
          ${notes ? `<div style="margin-top:6px">Notes: ${notes}</div>` : ""}
        </div>
        <div style="display:flex;justify-content:space-between;margin-top:48px;font-size:12.5px">
          <div style="text-align:center">_____________________<br/>Receptionist</div>
          <div style="text-align:center">_____________________<br/>Accountant</div>
          <div style="text-align:center">_____________________<br/>Medical Superintendent</div>
        </div>
      </div>`;
    printHTML(html, `Daily Closing ${iso}`);
  };

  // ---- Desk card (plain render fn — NOT a nested component, so inputs keep focus) ----
  const renderDesk = (r) => {
    const v = varianceOf(r);
    const hasVar = HAS_VAR(v);
    const m = meta[r.key] || {};
    const done = !!confirmed[r.key];
    const dot = done ? "#16a34a" : hasVar ? (v < 0 ? "#dc2626" : "#b45309") : "#94a3b8";

    if (done) {
      const rc = reasonByCode(m.reasonCode);
      return (
        <div key={r.key} className="card p-3 border-l-4" style={{ borderLeftColor: "#16a34a", background: "#f0fdf4" }}>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <i className="pi pi-check-circle text-green-600" />
              <span className="font-semibold truncate">{r.name}</span>
              <Tag value="Confirmed" severity="success" rounded />
            </div>
            {!isClosed && <Button label="Edit" icon="pi pi-pencil" text size="small" onClick={() => editDesk(r)} />}
          </div>
          <div className="text-sm text-gray-600 mt-1 flex flex-wrap gap-x-3 gap-y-1">
            <span>System <b>{pkr(r.cash)}</b></span>
            <span>Counted <b>{pkr(Number(counted[r.key]) || 0)}</b></span>
            <span>Variance <b className={!hasVar ? "text-green-600" : v < 0 ? "text-red-600" : "text-amber-600"}>{pkr(v)}</b></span>
            {hasVar && rc && (<span>· {rc.label} <Tag className="ml-1" value={m.settled ? "Resolved" : "Pending"} severity={m.settled ? "success" : "warning"} rounded /></span>)}
          </div>
        </div>
      );
    }

    return (
      <div key={r.key} className="card p-3 border-l-4" style={{ borderLeftColor: dot }}>
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ background: dot }} />
            <span className="font-semibold truncate">{r.name}</span>
            <span className="text-xs text-gray-400">{r.count} visits</span>
          </div>
          <div className="text-sm text-gray-500">System <b>{pkr(r.cash)}</b></div>
        </div>

        <div className="flex flex-wrap items-center gap-2 mt-2">
          <label className="text-sm font-medium text-gray-600">Counted cash</label>
          <InputNumber
            value={counted[r.key] ?? null}
            onValueChange={(e) => setCounted((prev) => ({ ...prev, [r.key]: e.value ?? 0 }))}
            mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
            minFractionDigits={0} maxFractionDigits={0} inputStyle={{ width: "9rem" }} placeholder="Enter counted"
            disabled={isClosed}
          />
          <Button icon="pi pi-equals" text rounded size="small" onClick={() => fillRow(r)} disabled={isClosed}
            tooltip="Same as system" tooltipOptions={{ position: "top" }} />
          {hasVar
            ? <Tag value={`${v < 0 ? "Short" : "Excess"} ${pkr(Math.abs(v))}`} severity={v < 0 ? "danger" : "warning"} />
            : (counted[r.key] != null ? <Tag value="Balanced" severity="success" /> : <span className="text-xs text-gray-400">enter the counted cash</span>)}
          <div className="ml-auto">
            <Button label="Save desk" icon="pi pi-save" size="small" onClick={() => confirmDesk(r)} disabled={isClosed} />
          </div>
        </div>

        {hasVar && (
          <div className="mt-3 rounded-lg p-3 space-y-2" style={{ background: v < 0 ? "#fef2f2" : "#fffbeb" }}>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Reason for the difference</label>
                <Dropdown value={m.reasonCode || null} options={REASONS} optionLabel="label" optionValue="code"
                  placeholder="Why is it different?" className="w-full" disabled={isClosed}
                  onChange={(e) => { const rc = reasonByCode(e.value); setMetaFor(r.key, { reasonCode: e.value, settled: rc ? rc.settledDefault : false }); }} />
              </div>
              <div className="flex items-end justify-between gap-2">
                <div className="text-xs text-gray-500 flex-1">{reasonByCode(m.reasonCode)?.hint || ""}</div>
                <label className="flex items-center gap-2 text-xs font-medium text-gray-600 whitespace-nowrap">
                  <InputSwitch checked={!!m.settled} onChange={(e) => setMetaFor(r.key, { settled: e.value })} disabled={isClosed} />
                  Resolved
                </label>
              </div>
            </div>
            <InputTextarea value={m.reasonNote || ""} onChange={(e) => setMetaFor(r.key, { reasonNote: e.target.value })}
              rows={1} autoResize className="w-full" placeholder="Note (who / when / recovery plan)…" disabled={isClosed} />
          </div>
        )}
      </div>
    );
  };

  const progressPct = rows.length ? Math.round((confirmedCount / rows.length) * 100) : 0;

  return (
    <div className="w-full flex flex-col gap-3 xl:h-[calc(100vh-8rem)]">
      {/* Action bar */}
      <div className="card p-3 flex flex-wrap items-center gap-3 shrink-0">
        <div className="flex items-center gap-2 mr-1">
          <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: "#2563eb", color: "#fff" }}>
            <i className="pi pi-calculator" />
          </span>
          <div className="font-bold leading-tight">Daily Closing</div>
        </div>
        <div className="flex flex-col gap-1">
          <label className="text-xs font-medium text-gray-500">Day</label>
          <Calendar value={date} onChange={(e) => setDate(e.value)} dateFormat="dd M yy" showButtonBar maxDate={new Date()} />
        </div>
        <Button label="Load" icon="pi pi-search" severity="secondary" outlined onClick={load} loading={isLoading} className="mt-4" />
        <Tag className="mt-4" value={isClosed ? "Closed" : "Open"} severity={isClosed ? "success" : "warning"} icon={isClosed ? "pi pi-lock" : "pi pi-lock-open"} />
        <div className="ml-auto flex items-center gap-2 mt-4">
          <Button label="Print" icon="pi pi-print" severity="secondary" text onClick={printClosing} disabled={!rows.length} />
          <Button label="Export CSV" icon="pi pi-download" severity="secondary" text onClick={exportCsv} disabled={!rows.length} />
        </div>
      </div>

      {/* Full-width two-column workspace — only the desk list scrolls */}
      <div className="flex-1 min-h-0 grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
        {/* LEFT — desks (one by one) */}
        <div className="xl:col-span-2 flex flex-col min-h-0">
          <div className="flex flex-wrap items-center justify-between gap-2 shrink-0 mb-2">
            <div>
              <h3 className="font-semibold">Desks — save each one</h3>
              <p className="text-xs text-gray-500">Enter the counted cash for a desk and press “Save desk”. Do them one at a time.</p>
            </div>
            <span className="text-xs text-gray-400">{confirmedCount}/{rows.length} confirmed</span>
          </div>
          <div className="flex-1 min-h-0 space-y-3 overflow-visible xl:overflow-y-auto xl:pr-1">
            {rows.length === 0 ? (
              <div className="card p-8 text-center text-gray-400">No collections for this day.</div>
            ) : (
              rows.map((r) => renderDesk(r))
            )}
          </div>
        </div>

        {/* RIGHT — day summary (does not scroll) */}
        <div className="min-h-0 xl:overflow-y-auto">
          <div className="card p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="font-semibold">Day Summary</div>
              <span className="text-xs text-gray-500">{new Date(iso).toDateString()}</span>
            </div>

            {/* Progress */}
            <div>
              <div className="flex justify-between text-xs text-gray-500 mb-1">
                <span>Desks confirmed</span><span>{confirmedCount} / {rows.length}</span>
              </div>
              <ProgressBar value={progressPct} showValue={false} style={{ height: "8px" }} />
            </div>

            {/* Totals */}
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">System Cash</div><div className="font-bold">{pkr(t.cash)}</div></div>
              <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Counted Cash</div><div className="font-bold">{pkr(totalCounted)}</div></div>
              <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Net Variance</div><div className={`font-bold ${balanced ? "text-green-600" : totalVariance < 0 ? "text-red-600" : "text-amber-600"}`}>{pkr(totalVariance)}</div></div>
              <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Unresolved</div><div className={`font-bold ${unresolvedTotal > 0.5 ? "text-red-600" : "text-green-600"}`}>{pkr(unresolvedTotal)}</div></div>
            </div>
            <div className="text-xs text-gray-500">
              Short <b className="text-red-600">{pkr(shortTotal)}</b> · Excess <b className="text-amber-600">{pkr(excessTotal)}</b> · Digital <b>{pkr(t.digital)}</b> · Card <b>{pkr(t.program)}</b>
            </div>

            {/* Official closing time */}
            <div className="rounded-lg p-2 text-sm flex items-center gap-2" style={{ background: "#eff6ff", color: "#1e40af" }}>
              <i className="pi pi-clock" />
              <span>Official closing time <b>{closingTime}</b>{beforeOfficial && !isClosed ? " — closing now counts as early" : ""}</span>
            </div>

            {/* Notes */}
            <div>
              <label className="text-xs font-medium text-gray-500">Day notes (optional)</label>
              <InputTextarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} autoResize className="w-full mt-1"
                placeholder="e.g. Reception One handed Rs 20,000 to MS at 2pm." disabled={isClosed} />
            </div>

            {/* Close / status */}
            {isClosed ? (
              <div className="space-y-2">
                <div className="hms-status hms-status--saved">
                  <i className="pi pi-check-circle" />
                  <span>Closed by {saved.closedBy?.name || "—"} · {fmtWhen(saved.closedAt)}</span>
                </div>
                {saved.earlyClose && (
                  <div className="hms-status hms-status--dirty">
                    <i className="pi pi-info-circle" />
                    <span>Closed early. Reason: {saved.earlyReason || "—"}</span>
                  </div>
                )}
                <Button label="Reopen day" icon="pi pi-lock-open" severity="secondary" outlined className="w-full" onClick={reopenDay} loading={isSaving} />
              </div>
            ) : (
              <Button
                label={allConfirmed ? "Close Day" : `Confirm all desks (${confirmedCount}/${rows.length})`}
                icon="pi pi-lock" className="w-full" onClick={closeDay}
                disabled={!rows.length || !allConfirmed} loading={isSaving}
              />
            )}
          </div>
        </div>
      </div>

      {/* Early-close reason dialog */}
      <Dialog header="Closing before the official time" visible={earlyOpen} onHide={() => setEarlyOpen(false)}
        style={{ width: "30rem" }} breakpoints={{ "640px": "95vw" }} modal dismissableMask>
        <div className="space-y-3">
          <div className="hms-status hms-status--dirty">
            <i className="pi pi-clock" />
            <span>Official closing time is {closingTime}. Please state why the day is being closed early.</span>
          </div>
          <InputTextarea value={earlyReason} onChange={(e) => setEarlyReason(e.target.value)} rows={3} autoResize className="w-full"
            placeholder="e.g. All desks handed over; MS approved early close for public holiday." />
          <div className="flex justify-end gap-2">
            <Button label="Cancel" severity="secondary" outlined onClick={() => setEarlyOpen(false)} />
            <Button label="Close Day" icon="pi pi-lock" disabled={!earlyReason.trim()} loading={isSaving}
              onClick={() => doClose(true, earlyReason.trim())} />
          </div>
        </div>
      </Dialog>
    </div>
  );
};
