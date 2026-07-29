import { useState, useEffect, useContext, useRef } from "react";
import { Calendar } from "primereact/calendar";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { Dropdown } from "primereact/dropdown";
import { Dialog } from "primereact/dialog";
import { ProgressBar } from "primereact/progressbar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { useFeeReport } from "../hooks/useFeeReport";
import { useClosing } from "../hooks/useClosing";
import { useLedger } from "../hooks/useLedger";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
// Shared with the Employee Ledger: the same event must be classified the same way on both screens.
import { REASONS, reasonByCode, HAS_VAR } from "../cashVariance";
import { ReportSheet, sheetStyles } from "../shared/ReportSheet";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printElement, printEscpos } from "@/utils/printReceipt";
import { closingReportEscpos } from "../escposReports";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(
    Number(n) || 0
  );

const toISODate = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const fmtWhen = (iso) => { if (!iso) return ""; try { return new Date(iso).toLocaleString(); } catch { return iso; } };
// "HH:mm" (24h, how it's stored) -> friendly "6:00 PM" for display.
const to12h = (hm) => { const [h, m] = `${hm || "18:00"}`.split(":").map(Number); const H = ((h || 0) % 12) || 12; return `${H}:${`${m || 0}`.padStart(2, "0")} ${(h || 0) < 12 ? "AM" : "PM"}`; };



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
  const { getSummary, getHandovers, postEntry, isSaving: ledgerSaving } = useLedger();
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
  const [balances, setBalances] = useState({});   // staffId -> outstanding owed (from the ledger)
  const [deskKey, setDeskKey] = useState(null);    // the desk currently open in the close dialog
  const [settleAmt, setSettleAmt] = useState(null); // amount to settle against the desk's outstanding
  const closingRef = useRef(null); // printable closing document (logo'd)
  // Cash each desk already handed to the accountant TODAY, outside this closing.
  const [handedEarly, setHandedEarly] = useState({});
  // Desks the user has typed into but not yet saved. A live refresh must not overwrite those, or a
  // count being entered would vanish under the accountant's fingers when another desk takes a fee.
  const dirtyRef = useRef(new Set());

  const refreshBalances = async () => {
    const s = await getSummary();
    const m = {};
    (s?.summary || []).forEach((x) => { m[x.staffId] = x.outstanding; });
    setBalances(m);
  };

  /**
   * @param {boolean} keepEdits  true for a live refresh — figures update, half-typed counts survive.
   */
  const load = async (keepEdits = false) => {
    const iso = toISODate(date || new Date());
    const [data, closing, hand] = await Promise.all([
      getFeeReport(iso, iso), getClosing(iso), getHandovers(iso).catch(() => ({})),
    ]);
    setReport(data);
    setHandedEarly(hand || {});
    const cmap = {}, mmap = {}, fmap = {};
    (closing?.lines || []).forEach((l) => {
      cmap[l.key] = l.countedCash;
      mmap[l.key] = { reasonCode: l.reasonCode || "", reasonNote: l.reasonNote || "", settled: l.settled ?? true };
      fmap[l.key] = !!l.confirmed;
    });
    const merge = (next, prev) => {
      if (!keepEdits) return next;
      const out = { ...next };
      dirtyRef.current.forEach((k) => { if (k in prev) out[k] = prev[k]; });
      return out;
    };
    setCounted((prev) => merge(cmap, prev));
    setMeta((prev) => merge(mmap, prev));
    setConfirmed((prev) => merge(fmap, prev));
    if (!keepEdits || !dirtyRef.current.size) setNotes(closing?.notes || "");
    setSaved(closing || null);
    refreshBalances();
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, []);

  /**
   * Live. A fee taken at any desk changes the expected cash here, and cash handed to the accountant
   * changes it too. Reloading the page to see either was the wrong answer: this is the screen where a
   * stale expectation gets written into somebody's ledger as a debt.
   */
  useLiveRefresh(["transactions", "closings", "ledger"], () => { load(true); });

  const rows = report?.byReceptionist || [];
  const t = report?.totals || { cash: 0, digital: 0, program: 0, revenue: 0, visits: 0 };

  /**
   * What the desk should physically be holding: everything they collected in cash, MINUS anything they
   * already handed to the accountant today.
   *
   * Without the subtraction a desk that handed in Rs 8,960 at lunchtime counts Rs 8,960 short at 6pm —
   * and the closing writes that fiction into their ledger as a debt they have to pay back.
   */
  const earlyOf = (r) => Number(handedEarly[r.key]?.amount) || 0;
  const expectedOf = (r) => (Number(r.cash) || 0) - earlyOf(r);

  const varianceOf = (r) => (Number(counted[r.key]) || 0) - expectedOf(r);
  const totalCounted = rows.reduce((s, r) => s + (Number(counted[r.key]) || 0), 0);
  const totalEarly = rows.reduce((s, r) => s + earlyOf(r), 0);
  const totalExpected = rows.reduce((s, r) => s + expectedOf(r), 0);
  const totalVariance = totalCounted - totalExpected;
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

  // Any edit claims the desk: a live refresh leaves claimed desks alone until they are saved.
  const claim = (key) => { dirtyRef.current.add(key); };
  const release = (keys) => { (keys || []).forEach((k) => dirtyRef.current.delete(k)); };

  const setMetaFor = (key, patch) =>
    setMeta((prev) => ({ ...prev, [key]: { reasonCode: "", reasonNote: "", settled: false, ...prev[key], ...patch } }));
  const fillRow = (r) => { claim(r.key); setCounted((prev) => ({ ...prev, [r.key]: expectedOf(r) })); };

  // Persist the whole day (used by every per-desk save and by close/reopen).
  const persist = async ({ close = false, reopen = false, earlyClose = false, earlyReasonText = "", confirmedMap = confirmed } = {}) => {
    const payload = {
      date: iso,
      lines: rows.map((r) => {
        const v = varianceOf(r);
        const m = meta[r.key] || {};
        return {
          key: r.key, name: r.name, visits: r.count,
          // systemCash is what the closing RECONCILES — the cash that should be in the drawer, which
          // is not the same as everything collected once part of it has already been handed in.
          systemCash: expectedOf(r),
          collectedCash: Number(r.cash) || 0,
          handedOverEarly: earlyOf(r),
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
    // Saved — the server is now the truth for these desks, so live refreshes may update them again.
    release(rows.map((r) => r.key));
    refreshBalances();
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
      setDeskKey(null); setSettleAmt(null);
      showGlobalToast({ severity: "success", summary: "Saved", detail: `${r.name} confirmed.`, life: 2000 });
    } catch (e) {
      setConfirmed(confirmed);
      showGlobalToast({ severity: "error", summary: "Save failed", detail: e?.response?.data?.message || "Could not save this desk", life: 3500 });
    }
  };

  // Record a payment from this receptionist against what they owe (reduces their ledger balance).
  const settlePrevious = async (r) => {
    const amount = Number(settleAmt) || 0;
    if (!(amount > 0)) {
      showGlobalToast({ severity: "warn", summary: "Enter an amount", detail: "Type how much the employee paid back.", life: 3000 });
      return;
    }
    try {
      await postEntry({ staffId: r.key, staffName: r.name, kind: "settlement", amount, note: `Settled at daily closing ${iso}`, date: iso });
      setSettleAmt(null);
      await refreshBalances();
      showGlobalToast({ severity: "success", summary: "Payment recorded", detail: `${pkr(amount)} settled for ${r.name}.`, life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not record", detail: e?.response?.data?.message || "Failed to record the payment", life: 3500 });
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

  const printClosing = async () => {
    try {
      const lines = rows.map((r) => ({
        name: r.name,
        systemCash: expectedOf(r),
        collectedCash: Number(r.cash) || 0,
        handedOverEarly: earlyOf(r),
        countedCash: Number(counted[r.key]) || 0,
        variance: (Number(counted[r.key]) || 0) - (Number(r.cash) || 0),
      }));
      if (await printEscpos(closingReportEscpos({ date: iso, lines }, settings))) return;
    } catch (e) { console.error("Closing report ESC/POS failed:", e); }
    printElement(closingRef.current, `Daily Closing ${iso}`);
  };

  // The printable closing document — same logo'd government-form frame as the other reports.
  const closingDoc = (compact) => {
    const st = sheetStyles(compact);
    const sheetMeta = [
      { label: "Date", value: new Date(iso).toDateString() },
      { label: "Status", value: isClosed ? "Closed" : "Open" },
      ...(isClosed ? [{ label: "Closed by", value: `${saved.closedBy?.name || "—"} · ${fmtWhen(saved.closedAt)}${saved.earlyClose ? ` · early (official ${to12h(saved.closingTime || closingTime)}) — ${saved.earlyReason || ""}` : ""}` }] : []),
      { label: "Official closing", value: to12h(closingTime) },
    ];
    return (
      <ReportSheet title="DAILY CASH CLOSING" badge="RECONCILIATION" settings={settings} compact={compact}
        meta={sheetMeta} signatures={["Receptionist", "Accountant", "Medical Superintendent"]}>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <thead>
            <tr>
              <th style={st.th}>Receptionist</th>
              <th style={{ ...st.th, textAlign: "center" }}>Visits</th>
              <th style={{ ...st.th, textAlign: "right" }}>System</th>
              <th style={{ ...st.th, textAlign: "right" }}>Counted</th>
              <th style={{ ...st.th, textAlign: "right" }}>Variance</th>
              <th style={st.th}>Reason</th>
              <th style={{ ...st.th, textAlign: "center" }}>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const v = varianceOf(r); const m = meta[r.key] || {};
              const reason = HAS_VAR(v) ? (reasonByCode(m.reasonCode)?.label || "—") : "Balanced";
              const status = HAS_VAR(v) ? (m.settled ? "Resolved" : "Pending") : "";
              const vColor = !HAS_VAR(v) ? "#16a34a" : v < 0 ? "#dc2626" : "#b45309";
              return (
                <tr key={r.key}>
                  <td style={st.td}>{r.name}</td>
                  <td style={{ ...st.td, textAlign: "center" }}>{r.count}</td>
                  <td style={st.numTd}>{pkr(r.cash)}</td>
                  <td style={st.numTd}>{pkr(Number(counted[r.key]) || 0)}</td>
                  <td style={{ ...st.numTd, color: vColor, fontWeight: 600 }}>{pkr(v)}</td>
                  <td style={st.td}>{reason}{m.reasonNote ? ` — ${m.reasonNote}` : ""}</td>
                  <td style={{ ...st.td, textAlign: "center" }}>{status}</td>
                </tr>
              );
            })}
            <tr>
              <td style={{ ...st.td, fontWeight: 800 }}>TOTAL</td>
              <td style={{ ...st.td, textAlign: "center", fontWeight: 800 }}>{t.visits}</td>
              <td style={{ ...st.numTd, fontWeight: 800 }}>{pkr(t.cash)}</td>
              <td style={{ ...st.numTd, fontWeight: 800 }}>{pkr(totalCounted)}</td>
              <td style={{ ...st.numTd, fontWeight: 800 }}>{pkr(totalVariance)}</td>
              <td style={st.td} colSpan={2}></td>
            </tr>
          </tbody>
        </table>
        <div style={{ fontSize: st.base, marginTop: 8, lineHeight: 1.7 }}>
          <div>Digital / Bank: <b>{pkr(t.digital)}</b> · Health Card (non-cash): <b>{pkr(t.program)}</b></div>
          <div>Total short: <b style={{ color: "#dc2626" }}>{pkr(shortTotal)}</b> · Total excess: <b style={{ color: "#b45309" }}>{pkr(excessTotal)}</b> · Unresolved: <b>{pkr(unresolvedTotal)}</b></div>
          {notes ? <div style={{ marginTop: 4 }}>Notes: {notes}</div> : null}
        </div>
      </ReportSheet>
    );
  };

  // ---- Table column bodies (transactions-style: a row per desk + a per-desk action button) ----
  const statusOf = (r) => {
    const v = varianceOf(r);
    if (confirmed[r.key]) return { label: "Confirmed", severity: "success", icon: "pi pi-check-circle" };
    if (counted[r.key] == null) return { label: "Pending", severity: "secondary", icon: "pi pi-clock" };
    if (!HAS_VAR(v)) return { label: "Balanced", severity: "success", icon: "pi pi-check" };
    return v < 0 ? { label: `Short ${pkr(-v)}`, severity: "danger", icon: "pi pi-arrow-down" }
                 : { label: `Excess ${pkr(v)}`, severity: "warning", icon: "pi pi-arrow-up" };
  };
  const varianceBody = (r) => {
    const v = varianceOf(r);
    if (counted[r.key] == null) return <span className="text-gray-300">—</span>;
    const c = !HAS_VAR(v) ? "text-green-600" : v < 0 ? "text-red-600" : "text-amber-600";
    return <span className={`font-semibold ${c}`}>{pkr(v)}</span>;
  };
  const balanceBody = (r) => {
    const b = Number(balances[r.key]) || 0;
    if (Math.abs(b) < 0.5) return <span className="text-green-600 text-sm">Clear</span>;
    return b > 0
      ? <Tag value={`Owes ${pkr(b)}`} severity="danger" rounded />
      : <Tag value={`Credit ${pkr(-b)}`} severity="info" rounded />;
  };
  const statusBody = (r) => { const s = statusOf(r); return <Tag value={s.label} severity={s.severity} icon={s.icon} rounded />; };
  const actionBody = (r) => (
    <div className="flex gap-1.5">
      <Button icon={confirmed[r.key] ? "pi pi-pencil" : "pi pi-calculator"} rounded outlined size="small"
        severity={confirmed[r.key] ? "secondary" : "primary"}
        tooltip={confirmed[r.key] ? "Edit" : "Count cash"} tooltipOptions={{ position: "top" }}
        onClick={() => { setSettleAmt(null); setDeskKey(r.key); }} disabled={isClosed && !confirmed[r.key]} />
    </div>
  );

  const progressPct = rows.length ? Math.round((confirmedCount / rows.length) * 100) : 0;

  // ---- Per-desk close dialog (mirrors the transactions action → dialog pattern) ----
  const deskRow = rows.find((r) => r.key === deskKey) || null;
  const deskDialog = deskRow && (() => {
    const r = deskRow;
    const v = varianceOf(r);
    const hasVar = HAS_VAR(v);
    const m = meta[r.key] || {};
    const owed = Number(balances[r.key]) || 0;
    return (
      <Dialog header={<span className="flex items-center gap-2"><i className="pi pi-calculator" /> Count cash — {r.name}</span>}
        visible={!!deskKey} onHide={() => { setDeskKey(null); setSettleAmt(null); }}
        style={{ width: "34rem" }} breakpoints={{ "640px": "95vw" }} modal dismissableMask>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-2 text-sm">
            <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Visits</div><div className="font-bold">{r.count}</div></div>
            <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">System cash</div><div className="font-bold">{pkr(r.cash)}</div></div>
          </div>

          <div>
            <label className="text-sm font-medium text-gray-600">Counted cash</label>
            <div className="flex items-center gap-2 mt-1">
              <InputNumber value={counted[r.key] ?? null}
                onValueChange={(e) => { claim(r.key); setCounted((prev) => ({ ...prev, [r.key]: e.value ?? 0 })); }}
                mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
                minFractionDigits={0} maxFractionDigits={0} inputStyle={{ width: "11rem" }} placeholder="Enter counted"
                disabled={isClosed} autoFocus />
              <Button icon="pi pi-equals" text rounded size="small" onClick={() => fillRow(r)} disabled={isClosed}
                tooltip="Same as system" tooltipOptions={{ position: "top" }} />
              {hasVar
                ? <Tag value={`${v < 0 ? "Short" : "Excess"} ${pkr(Math.abs(v))}`} severity={v < 0 ? "danger" : "warning"} />
                : (counted[r.key] != null ? <Tag value="Balanced" severity="success" /> : null)}
            </div>
          </div>

          {hasVar && (
            <div className="rounded-lg p-3 space-y-2" style={{ background: v < 0 ? "#fef2f2" : "#fffbeb" }}>
              <div>
                <label className="block text-xs font-semibold text-gray-600 mb-1">Reason for the difference</label>
                <Dropdown value={m.reasonCode || null} options={REASONS} optionLabel="label" optionValue="code"
                  placeholder="Why is it different?" className="w-full" disabled={isClosed}
                  onChange={(e) => { claim(r.key); const rc = reasonByCode(e.value); setMetaFor(r.key, { reasonCode: e.value, settled: rc ? rc.settledDefault : false }); }} />
              </div>
              <div className="flex items-center justify-between gap-2">
                <div className="text-xs text-gray-500 flex-1">{reasonByCode(m.reasonCode)?.hint || ""}</div>
                {m.reasonCode ? (
                  m.settled
                    ? <Tag value="Accounted for" severity="success" icon="pi pi-check" />
                    : <Tag value="Owed — carried" severity="danger" icon="pi pi-arrow-right" />
                ) : null}
              </div>
              <InputTextarea value={m.reasonNote || ""} onChange={(e) => { claim(r.key); setMetaFor(r.key, { reasonNote: e.target.value }); }}
                rows={1} autoResize className="w-full" placeholder="Note (who / when / recovery plan)…" disabled={isClosed} />
              <div className="text-[11px] text-gray-500">
                A <b>shortage</b> is carried to {r.name}&apos;s ledger as an amount owed until settled; “deposited”, “expense” and “waived” are treated as accounted for. To clear an owed amount, use <b>Record payment</b> below.
              </div>
            </div>
          )}

          {/* Outstanding balance + settle-a-payment (from the running ledger) */}
          <div className="rounded-lg p-3 border" style={{ borderColor: owed > 0.5 ? "#fecaca" : "#e5e7eb", background: owed > 0.5 ? "#fef2f2" : "#f8fafc" }}>
            <div className="flex items-center justify-between">
              <span className="text-sm font-semibold text-gray-700">Outstanding balance</span>
              {Math.abs(owed) < 0.5
                ? <span className="text-green-600 font-semibold text-sm">Clear</span>
                : <span className={`font-bold ${owed > 0 ? "text-red-600" : "text-blue-600"}`}>{owed > 0 ? `Owes ${pkr(owed)}` : `Credit ${pkr(-owed)}`}</span>}
            </div>
            {owed > 0.5 && (
              <div className="flex items-center gap-2 mt-2">
                <InputNumber value={settleAmt} onValueChange={(e) => setSettleAmt(e.value)}
                  mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK"
                  minFractionDigits={0} maxFractionDigits={0} inputStyle={{ width: "10rem" }} placeholder="Amount paid" />
                <Button label="Record payment" icon="pi pi-wallet" size="small" severity="success" outlined
                  loading={ledgerSaving} onClick={() => settlePrevious(r)} />
                <Button label="Pay full" text size="small" onClick={() => setSettleAmt(owed)} />
              </div>
            )}
          </div>

          <div className="flex justify-end gap-2 pt-1">
            <Button label="Cancel" severity="secondary" outlined onClick={() => { setDeskKey(null); setSettleAmt(null); }} />
            {confirmed[r.key] && !isClosed && (
              <Button label="Unconfirm" icon="pi pi-lock-open" severity="warning" outlined
                onClick={() => { editDesk(r); setDeskKey(null); }} />
            )}
            <Button label={confirmed[r.key] ? "Save" : "Confirm"} icon="pi pi-check"
              loading={isSaving} disabled={isClosed || counted[r.key] == null} onClick={() => confirmDesk(r)} />
          </div>
        </div>
      </Dialog>
    );
  })();

  // Small KPI card for the summary strip.
  const Kpi = ({ label, value, tone = "#334155", hint }) => (
    <div className="card p-3">
      <div className="text-xs text-gray-500">{label}</div>
      <div className="text-lg font-bold" style={{ color: tone }}>{value}</div>
      {hint ? <div className="text-[11px] text-gray-400 mt-0.5">{hint}</div> : null}
    </div>
  );

  const tableHeader = (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="flex items-center gap-2">
        <span className="font-semibold">Staff cash</span>
        <span className="text-xs text-gray-400">{new Date(iso).toDateString()}</span>
      </div>
      <div className="flex items-center gap-3">
        <span className="text-xs text-gray-500">{confirmedCount} of {rows.length} confirmed</span>
        <div style={{ width: 120 }}><ProgressBar value={progressPct} showValue={false} style={{ height: 8 }} /></div>
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-3">
      {/* Header: title + day + status + actions (transactions-style top bar) */}
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <i className="pi pi-calculator" style={{ color: "#2563eb", fontSize: "1.2rem" }} />
          <span className="text-xl font-bold">Daily Closing</span>
          <Tag value={isClosed ? "Closed" : "Open"} severity={isClosed ? "success" : "warning"} icon={isClosed ? "pi pi-lock" : "pi pi-lock-open"} rounded />
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Calendar value={date} onChange={(e) => setDate(e.value)} dateFormat="dd M yy" showButtonBar maxDate={new Date()} />
          <Button label="Load" icon="pi pi-search" size="small" severity="secondary" outlined onClick={load} loading={isLoading} />
          <Button label="Print" icon="pi pi-print" size="small" text onClick={printClosing} disabled={!rows.length} />
          <Button label="Export" icon="pi pi-download" size="small" text onClick={exportCsv} disabled={!rows.length} />
        </div>
      </div>

      <p className="text-sm text-gray-500 px-1">
        Count each staff member&apos;s cash and confirm it. If someone hands over less than expected, the difference is added to their ledger and carried forward until they pay it back.
      </p>

      {/* Summary strip */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Kpi label="Expected cash" value={pkr(totalExpected)} tone="#2563eb"
          hint={totalEarly > 0.5 ? `${pkr(t.cash)} collected less ${pkr(totalEarly)} already handed in` : undefined} />
        <Kpi label="Counted cash" value={pkr(totalCounted)} tone="#0891b2" />
        <Kpi label="Difference" value={pkr(totalVariance)} tone={balanced ? "#16a34a" : totalVariance < 0 ? "#dc2626" : "#b45309"} hint={balanced ? "balanced" : totalVariance < 0 ? "short" : "extra cash"} />
        <Kpi label="Short to recover" value={pkr(shortTotal)} tone={shortTotal > 0.5 ? "#dc2626" : "#16a34a"} />
        <Kpi label="Confirmed" value={`${confirmedCount}/${rows.length}`} tone="#7c3aed" hint={`${progressPct}% done`} />
      </div>

      {/* Full-width staff table */}
      <div className="card">
        <DataTable header={tableHeader} value={rows} dataKey="key" size="small" showGridlines stripedRows rowHover
          emptyMessage="No cash was collected on this day." paginator={rows.length > 12} rows={12}>
          <Column header="#" body={(r, o) => o.rowIndex + 1} style={{ width: "3rem" }} />
          <Column field="name" header="Staff" body={(r) => <span className="font-medium">{r.name}</span>} style={{ minWidth: "11rem" }} />
          <Column field="count" header="Visits" style={{ width: "5rem" }} />
          <Column header="Collected" body={(r) => pkr(r.cash)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column header="Handed in earlier" style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }}
            body={(r) => (earlyOf(r) > 0.5
              ? <span className="text-green-600">{pkr(earlyOf(r))}</span>
              : <span className="text-gray-300">—</span>)} />
          <Column header="Expected in hand" body={(r) => <span className="font-semibold">{pkr(expectedOf(r))}</span>} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column header="Counted" body={(r) => counted[r.key] == null ? <span className="text-gray-300">—</span> : pkr(Number(counted[r.key]) || 0)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column header="Difference" body={varianceBody} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column header="Owes" body={balanceBody} style={{ minWidth: "8rem" }} />
          <Column header="Status" body={statusBody} style={{ minWidth: "8rem" }} />
          <Column header="Action" body={actionBody} style={{ width: "6rem", textAlign: "center" }} headerStyle={{ textAlign: "center" }} />
        </DataTable>
      </div>

      {/* Notes + close action */}
      <div className="card p-3 flex flex-col md:flex-row md:items-end gap-3">
        <div className="flex-1">
          <label className="text-xs font-medium text-gray-500">Day notes (optional)</label>
          <InputTextarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} autoResize className="w-full mt-1"
            placeholder="e.g. Amna handed Rs 20,000 to the MS at 2 pm." disabled={isClosed} />
        </div>
        <div className="md:w-72">
          {isClosed ? (
            <div className="space-y-2">
              <div className="hms-status hms-status--saved"><i className="pi pi-check-circle" /><span>Closed by {saved.closedBy?.name || "—"} · {fmtWhen(saved.closedAt)}</span></div>
              {saved.earlyClose && <div className="hms-status hms-status--dirty"><i className="pi pi-info-circle" /><span>Closed early. Reason: {saved.earlyReason || "—"}</span></div>}
              <Button label="Reopen day" icon="pi pi-lock-open" severity="secondary" outlined className="w-full" onClick={reopenDay} loading={isSaving} />
            </div>
          ) : (
            <>
              <Button label={allConfirmed ? "Close the day" : `Confirm every staff first (${confirmedCount}/${rows.length})`}
                icon="pi pi-lock" className="w-full" onClick={closeDay} disabled={!rows.length || !allConfirmed} loading={isSaving} />
              <div className="text-[11px] text-gray-400 mt-1 text-center">
                Official closing time {to12h(closingTime)}{beforeOfficial ? " · closing now counts as early" : ""}
              </div>
            </>
          )}
        </div>
      </div>

      {deskDialog}

      {/* Always-mounted hidden copy for printing */}
      <div style={{ position: "absolute", left: "-99999px", top: 0, width: "190mm" }} aria-hidden="true">
        <div ref={closingRef}>{closingDoc(false)}</div>
      </div>

      {/* Early-close reason dialog */}
      <Dialog header="Closing before the official time" visible={earlyOpen} onHide={() => setEarlyOpen(false)}
        style={{ width: "30rem" }} breakpoints={{ "640px": "95vw" }} modal dismissableMask>
        <div className="space-y-3">
          <div className="hms-status hms-status--dirty">
            <i className="pi pi-clock" />
            <span>The official closing time is {to12h(closingTime)}. Please say why you are closing the day early.</span>
          </div>
          <InputTextarea value={earlyReason} onChange={(e) => setEarlyReason(e.target.value)} rows={3} autoResize className="w-full"
            placeholder="e.g. All staff handed over; the MS approved an early close for the public holiday." />
          <div className="flex justify-end gap-2">
            <Button label="Cancel" severity="secondary" outlined onClick={() => setEarlyOpen(false)} />
            <Button label="Close the day" icon="pi pi-lock" disabled={!earlyReason.trim()} loading={isSaving}
              onClick={() => doClose(true, earlyReason.trim())} />
          </div>
        </div>
      </Dialog>
    </div>
  );
};
