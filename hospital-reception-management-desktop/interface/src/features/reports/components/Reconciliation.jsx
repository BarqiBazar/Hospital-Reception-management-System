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
import { useTransaction } from "@/features/transaction/hooks/useTransaction";
import { useClosing } from "../hooks/useClosing";
import { useLedger } from "../hooks/useLedger";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { outstandingOf } from "@/utils/balance";
// Shared with the Employee Ledger: the same event must be classified the same way on both screens.
import { REASONS, reasonByCode, HAS_VAR } from "../cashVariance";
import { claimApi } from "@/features/healthcard/api/claimApi";
import { ReportSheet, sheetStyles } from "../shared/ReportSheet";
import { PagePrintDialog } from "../shared/PagePrintDialog";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printThermalDoc } from "@/utils/printDocument";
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
  // The day's card-scheme activity — chiefly refunds paid, which belong to no receptionist's desk.
  const [claimDay, setClaimDay] = useState(null);
  const [claimDetail, setClaimDetail] = useState(false);
  const [meta, setMeta] = useState({});         // key -> { reasonCode, reasonNote, settled }
  const [confirmed, setConfirmed] = useState({}); // key -> bool
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(null);
  const [earlyOpen, setEarlyOpen] = useState(false);
  const [earlyReason, setEarlyReason] = useState("");
  const [balances, setBalances] = useState({});   // staffId -> outstanding owed (from the ledger)
  const [deskKey, setDeskKey] = useState(null);    // the desk currently open in the close dialog
  // The selected employee's OWN visits for this day. Counting cash without being able to see what
  // makes up the figure is guesswork — and a disputed shortage cannot be settled from a total alone.
  const [deskTxns, setDeskTxns] = useState(null);  // null = not loaded yet
  const [deskTxnsBusy, setDeskTxnsBusy] = useState(false);
  // "Registration history" — the same employee, but over a window they choose, separate from the
  // count-cash flow so looking something up never risks touching a cash count.
  const [histRow, setHistRow] = useState(null);      // the staff row being inspected
  const [histRange, setHistRange] = useState("day"); // day | 7 | 30 | month
  const [histTxns, setHistTxns] = useState(null);
  const [histBusy, setHistBusy] = useState(false);
  const [settleAmt, setSettleAmt] = useState(null); // amount to settle against the desk's outstanding
  const closingRef = useRef(null); // printable closing document (logo'd)
  const [formDialogOpen, setFormDialogOpen] = useState(false);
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
    const [data, closing, hand, claims] = await Promise.all([
      getFeeReport(iso, iso), getClosing(iso), getHandovers(iso).catch(() => ({})),
      // Health Card refunds paid today are real cash out of the drawer for visits that may be months
      // old, so the day's cash cannot be explained without them.
      claimApi.day(iso).catch(() => null),
    ]);
    setReport(data);
    setHandedEarly(hand || {});
    setClaimDay(claims || null);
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
  useLiveRefresh(["transactions", "closings", "ledger", "claims"], () => { load(true); });

  const { getTransactionsReport } = useTransaction();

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
      await printThermalDoc({
        build: () => closingReportEscpos({ date: iso, lines }, settings),
        htmlEl: closingRef.current,
        label: `Daily Closing ${iso}`,
      });
      return;
    } catch (e) { console.error("Closing report print failed:", e); }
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
      {/* Always available, including after the day is closed — looking up what someone registered is
          not part of counting cash and must not be blocked by it. */}
      <Button icon="pi pi-history" rounded outlined size="small" severity="info"
        tooltip="Registration history" tooltipOptions={{ position: "top" }}
        onClick={() => { setHistRow(r); setHistRange("day"); }} />
    </div>
  );

  const progressPct = rows.length ? Math.round((confirmedCount / rows.length) * 100) : 0;

  /**
   * Pull the selected employee's visits for the day being closed. Bounded to 200 — a single desk does
   * not record more than that in a day, and the point is to SEE the money, not to page a ledger.
   */
  useEffect(() => {
    if (!deskKey) { setDeskTxns(null); return; }
    let cancelled = false;
    (async () => {
      setDeskTxnsBusy(true);
      try {
        const iso = toISODate(date || new Date());
        const r = await getTransactionsReport({ createdBy: deskKey, startDate: iso, endDate: iso, page: 0, rows: 200 });
        if (!cancelled) setDeskTxns(r?.transactions || []);
      } catch {
        if (!cancelled) setDeskTxns([]);
      } finally {
        if (!cancelled) setDeskTxnsBusy(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [deskKey, date]);

  /**
   * The window the history dialog is showing, anchored on the day being closed rather than on "today"
   * — an accountant reviewing last Tuesday means that Tuesday's week, not this one.
   */
  const histWindow = () => {
    const anchorDate = date || new Date();
    const end = new Date(anchorDate);
    const start = new Date(anchorDate);
    if (histRange === "7") start.setDate(start.getDate() - 6);
    else if (histRange === "30") start.setDate(start.getDate() - 29);
    else if (histRange === "month") start.setDate(1);
    return { startDate: toISODate(start), endDate: toISODate(end) };
  };

  // Load that employee's registrations for the chosen window.
  useEffect(() => {
    if (!histRow) { setHistTxns(null); return; }
    let cancelled = false;
    (async () => {
      setHistBusy(true);
      try {
        const { startDate, endDate } = histWindow();
        const res = await getTransactionsReport({ createdBy: histRow.key, startDate, endDate, page: 0, rows: 300 });
        if (!cancelled) setHistTxns(res?.transactions || []);
      } catch {
        if (!cancelled) setHistTxns([]);
      } finally {
        if (!cancelled) setHistBusy(false);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [histRow, histRange, date]);

  /** Card-scheme share of one visit; older rows predate the split and fall back to their method. */
  const owedOn = (x) => (x?.fee?.programme != null
    ? Number(x.fee.programme) || 0
    : (x?.paymentMethod === "health_card" ? Number(x.grandTotal) || 0 : 0));

  /** Totals for whatever the history dialog is currently showing. */
  const histTotals = (histTxns || []).reduce((a, x) => {
    const owed = owedOn(x);
    const got = Number(x.paidAmount) || 0;
    a.visits += 1;
    a.card += owed;
    if (got > 0) { if (x.paymentMethod === "cash") a.cash += got; else a.digital += got; }
    if (owed === 0 && got === 0 && !x.balance) a.free += 1;   // an unpaid lab fee is not a free visit
    return a;
  }, { visits: 0, cash: 0, digital: 0, card: 0, free: 0 });

  const historyDialog = histRow && (
    <Dialog
      header={<span className="flex items-center gap-2"><i className="pi pi-history" /> Registrations — {histRow.name}</span>}
      visible={!!histRow} onHide={() => setHistRow(null)}
      style={{ width: "52rem" }} breakpoints={{ "900px": "96vw" }} contentStyle={{ maxHeight: "78vh" }} modal dismissableMask>
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-gray-500">Period</span>
          <Dropdown value={histRange} onChange={(e) => setHistRange(e.value)} className="w-60"
            options={[
              { label: `This day (${toISODate(date || new Date())})`, value: "day" },
              { label: "This day + 6 before", value: "7" },
              { label: "This day + 29 before", value: "30" },
              { label: "From the 1st of the month", value: "month" },
            ]} />
          <span className="ml-auto text-[11px] text-gray-400">
            {histBusy ? "loading…" : `${histTotals.visits} registration${histTotals.visits === 1 ? "" : "s"}`}
          </span>
        </div>

        {/* High-level first, detail underneath. */}
        <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-sm">
          <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Registrations</div><div className="font-bold">{histTotals.visits}</div></div>
          <div className="rounded-lg p-2" style={{ background: "#eff6ff" }}><div className="text-xs" style={{ color: "#1e40af" }}>Cash</div><div className="font-bold">{pkr(histTotals.cash)}</div></div>
          <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Non-cash</div><div className="font-bold">{pkr(histTotals.digital)}</div></div>
          <div className="rounded-lg p-2" style={{ background: "#f0f9ff" }}><div className="text-xs" style={{ color: "#0369a1" }}>Card pays</div><div className="font-bold" style={{ color: "#0369a1" }}>{pkr(histTotals.card)}</div></div>
          <div className="rounded-lg p-2" style={{ background: "#f0fdf4" }}><div className="text-xs" style={{ color: "#15803d" }}>Free visits</div><div className="font-bold" style={{ color: "#15803d" }}>{histTotals.free}</div></div>
        </div>

        <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#e5e7eb" }}>
          {histBusy ? (
            <div className="p-3 text-sm text-gray-400">Loading registrations…</div>
          ) : !(histTxns || []).length ? (
            <div className="p-3 text-sm text-gray-400">No registrations in this period.</div>
          ) : (
            <DataTable value={histTxns} size="small" stripedRows showGridlines dataKey="_id"
              paginator={(histTxns || []).length > 12} rows={12} scrollable scrollHeight="22rem">
              <Column header="When" style={{ width: "9.5rem" }}
                body={(x) => (x.createdAt ? new Date(x.createdAt).toLocaleString("en-PK", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—")} />
              <Column header="Receipt" style={{ width: "9rem" }} body={(x) => <span className="text-xs">{x.orderNumber || x.receiptNumber || "—"}</span>} />
              <Column header="Patient" body={(x) => (
                <div className="leading-tight">
                  <div className="truncate">{x.patient_name || "Walk-in"}</div>
                  <div className="text-[11px] text-gray-400">{x.patient_ref || "—"}{x.patient_type ? ` · ${x.patient_type}` : ""}</div>
                </div>
              )} />
              <Column header="Desk" style={{ width: "8rem" }} body={(x) => <span className="text-xs">{x.category?.name || x.category?.code || "—"}</span>} />
              <Column header="Cash" style={{ width: "7rem", textAlign: "right" }} headerStyle={{ textAlign: "right" }}
                body={(x) => {
                  const got = Number(x.paidAmount) || 0;
                  const due = outstandingOf(x);
                  if (due > 0) return <span className="text-xs">{got > 0 ? <b>{pkr(got)} </b> : null}<span style={{ color: "#b45309" }}>due {pkr(due)}</span></span>;
                  return got > 0 ? <span className="font-semibold">{pkr(got)}</span> : <span className="text-gray-300">—</span>;
                }} />
              <Column header="Card pays" style={{ width: "7rem", textAlign: "right" }} headerStyle={{ textAlign: "right" }}
                body={(x) => (owedOn(x) > 0
                  ? <span style={{ color: "#0369a1" }}>{pkr(owedOn(x))}</span>
                  : <span className="text-gray-300">—</span>)} />
            </DataTable>
          )}
        </div>

        <div className="text-[11px] text-gray-500">
          Only the <b>Cash</b> column is money this person physically holds. Card-paid visits are owed by the card scheme, and non-cash payments went straight to the bank or wallet.
        </div>
      </div>
    </Dialog>
  );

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
        style={{ width: "46rem" }} breakpoints={{ "900px": "96vw" }} contentStyle={{ maxHeight: "78vh" }} modal dismissableMask>
        <div className="space-y-3">
          {/* What this person's day actually consisted of — money they hold, money they never held,
              and money nobody owes. Only the first of those is theirs to hand over. */}
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div className="rounded-lg p-2 bg-gray-50"><div className="text-xs text-gray-500">Visits</div><div className="font-bold">{r.count}</div></div>
            <div className="rounded-lg p-2" style={{ background: "#eff6ff" }}>
              <div className="text-xs" style={{ color: "#1e40af" }}>Cash collected</div>
              <div className="font-bold">{pkr(r.cash)}</div>
            </div>
            <div className="rounded-lg p-2" style={{ background: "#f0f9ff" }}>
              <div className="text-xs" style={{ color: "#0369a1" }}>Card pays</div>
              <div className="font-bold" style={{ color: "#0369a1" }}>{pkr(r.program || 0)}</div>
            </div>
          </div>
          <div className="grid grid-cols-3 gap-2 text-sm">
            <div className="rounded-lg p-2 bg-gray-50">
              <div className="text-xs text-gray-500">Non-cash taken</div>
              <div className="font-bold">{pkr(r.digital || 0)}</div>
            </div>
            <div className="rounded-lg p-2 bg-gray-50">
              <div className="text-xs text-gray-500">Handed in earlier</div>
              <div className="font-bold">{earlyOf(r) > 0.5 ? pkr(earlyOf(r)) : "—"}</div>
            </div>
            <div className="rounded-lg p-2" style={{ background: "#f0fdf4" }}>
              <div className="text-xs" style={{ color: "#15803d" }}>Should be holding</div>
              <div className="font-bold" style={{ color: "#15803d" }}>{pkr(expectedOf(r))}</div>
            </div>
          </div>
          <div className="text-[11px] text-gray-500">
            Only <b>cash collected</b> is theirs to hand over. Card-paid visits and bank/wallet payments never passed through their hands.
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

          {/* The visits behind those figures. A shortage is argued about with this list open. */}
          <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#e5e7eb" }}>
            <div className="flex items-center gap-2 px-3 py-2" style={{ background: "#f8fafc", borderBottom: "1px solid #eef2f6" }}>
              <i className="pi pi-list text-gray-400" />
              <span className="text-xs font-semibold text-gray-600">Visits recorded by {r.name}</span>
              <span className="ml-auto text-[11px] text-gray-400">
                {deskTxnsBusy ? "loading…" : `${(deskTxns || []).length} shown`}
              </span>
            </div>
            <div className="overflow-y-auto" style={{ maxHeight: "14rem" }}>
              {deskTxnsBusy ? (
                <div className="p-3 text-sm text-gray-400">Loading this desk&apos;s visits…</div>
              ) : !(deskTxns || []).length ? (
                <div className="p-3 text-sm text-gray-400">No visits recorded on this day.</div>
              ) : (deskTxns || []).map((x) => {
                const owed = x?.fee?.programme != null
                  ? Number(x.fee.programme) || 0
                  : (x.paymentMethod === "health_card" ? Number(x.grandTotal) || 0 : 0);
                const got = Number(x.paidAmount) || 0;
                const when = x.createdAt ? new Date(x.createdAt).toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" }) : "";
                return (
                  <div key={x._id} className="flex items-center gap-2 px-3 py-1.5 text-xs" style={{ borderBottom: "1px solid #f8fafc" }}>
                    <span className="text-gray-400 shrink-0" style={{ width: "3.2rem" }}>{when}</span>
                    <span className="flex-1 min-w-0 truncate">
                      {x.patient_name || "Walk-in"}
                      <span className="text-gray-400"> · {x.category?.name || x.category?.code || "—"}</span>
                    </span>
                    {owed > 0 ? (
                      <span className="shrink-0" style={{ color: "#0369a1" }} title="A card owes this — no cash changed hands">card {pkr(owed)}</span>
                    ) : got > 0 ? (
                      <span className="shrink-0 font-semibold">{pkr(got)}</span>
                    ) : outstandingOf(x) > 0 ? null : (
                      <span className="shrink-0 text-gray-300">{x.balance ? "paid later" : "free"}</span>
                    )}
                    {outstandingOf(x) > 0 ? <span className="shrink-0" style={{ color: "#b45309" }} title="Not paid yet — no cash changed hands">due {pkr(outstandingOf(x))}</span> : null}
                    {got > 0 && x.paymentMethod && x.paymentMethod !== "cash" ? (
                      <span className="shrink-0 text-[10px] rounded px-1" style={{ background: "#f1f5f9", color: "#64748b" }}>
                        {x.paymentMethod === "card" ? "card machine" : x.paymentMethod.replace("_", " ")}
                      </span>
                    ) : null}
                  </div>
                );
              })}
            </div>
            {!deskTxnsBusy && (deskTxns || []).length > 0 && (
              <div className="flex items-center justify-between px-3 py-2 text-[11px] font-semibold" style={{ borderTop: "1px solid #eef2f6", background: "#f9fafb" }}>
                <span className="text-gray-500">Cash in this list</span>
                <span>{pkr((deskTxns || []).reduce((a, x) => a + ((x.paymentMethod === "cash" ? Number(x.paidAmount) : 0) || 0), 0))}</span>
              </div>
            )}
            {/* Balances of earlier (or another desk's) lab visits received by this person that day: in the expected cash, not in the list. */}
            {Number(r.later) > 0 && (
              <div className="px-3 py-2 text-[11px]" style={{ borderTop: "1px solid #eef2f6", background: "#fffbeb", color: "#b45309" }}>
                Also received {pkr(r.later)} in laboratory balance payments that day (counted in the totals above; cash part included in expected cash).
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
      {/* Reserved even when empty, so every KPI in the row is the same height. */}
      <div className="text-[11px] text-gray-400 mt-0.5">{hint || " "}</div>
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
          <Button label="A4/A5 form" icon="pi pi-file-pdf" size="small" text onClick={() => setFormDialogOpen(true)} disabled={!rows.length}
            tooltip="Print or save at real paper size, with a printer picker" tooltipOptions={{ position: "top" }} />
          <Button label="Export" icon="pi pi-download" size="small" text onClick={exportCsv} disabled={!rows.length} />
        </div>
      </div>

      <p className="text-sm text-gray-500 px-1">
        Count each staff member&apos;s cash and confirm it. If someone hands over less than expected, the difference is added to their ledger and carried forward until they pay it back.
      </p>

      {/* Summary strip */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-3">
        <Kpi label="Expected cash" value={pkr(totalExpected)} tone="#2563eb"
          hint={totalEarly > 0.5 ? `${pkr(t.cash)} collected less ${pkr(totalEarly)} already handed in` : undefined} />
        <Kpi label="Counted cash" value={pkr(totalCounted)} tone="#0891b2" />
        <Kpi label="Difference" value={pkr(totalVariance)} tone={balanced ? "#16a34a" : totalVariance < 0 ? "#dc2626" : "#b45309"} hint={balanced ? "balanced" : totalVariance < 0 ? "short" : "extra cash"} />
        <Kpi label="Short to recover" value={pkr(shortTotal)} tone={shortTotal > 0.5 ? "#dc2626" : "#16a34a"} />
        <Kpi label="Card pays" value={pkr(t.program || 0)} tone="#0369a1" hint="owed by card schemes — not cash to hand over" />
        <Kpi label="Confirmed" value={`${confirmedCount}/${rows.length}`} tone="#7c3aed" hint={`${progressPct}% done`} />
      </div>

      {/* HEALTH CARD REFUNDS — cash that left the drawer today for visits that may be months old.
          It belongs to no receptionist, so it is deliberately NOT in anyone's expected cash above;
          showing it here is what stops the day's drawer looking short by an unexplained amount. */}
      {/*
        HEALTH CARD MONEY, AS ONE LINE.
        It matters to the day's cash — refunds left the drawer, and some of today's takings are owed
        back — but it is not the accountant's task here, which is counting desks. The figures stay on
        the surface; the receipt-by-receipt detail moved behind "View", so a busy day's list of refunds
        cannot push the desks it is explaining off the screen.
      */}
      {(claimDay?.refundsPaid > 0 || claimDay?.patientFundedAmount > 0) && (
        <div className="card p-3 flex flex-wrap items-center gap-x-4 gap-y-2" style={{ borderLeft: "4px solid #b45309" }}>
          <div className="flex items-center gap-2 min-w-0">
            <i className="pi pi-replay" style={{ color: "#b45309" }} />
            <span className="font-semibold text-sm">Health Card</span>
          </div>

          {claimDay?.refundsPaid > 0 && (
            <span className="text-sm">
              <b style={{ color: "#b45309" }}>− {pkr(claimDay.refundsPaid)}</b>
              <span className="text-gray-500"> refunded to {claimDay.refundCount} patient{claimDay.refundCount === 1 ? "" : "s"} (cash out)</span>
            </span>
          )}
          {claimDay?.patientFundedAmount > 0 && (
            <span className="text-sm">
              <b style={{ color: "#0369a1" }}>{pkr(claimDay.patientFundedAmount)}</b>
              <span className="text-gray-500"> taken against inactive cards (refundable later)</span>
            </span>
          )}

          <Button label="View" icon="pi pi-external-link" size="small" text className="ml-auto"
            onClick={() => setClaimDetail(true)} />
        </div>
      )}

      {/* The detail, on demand. */}
      <Dialog visible={claimDetail} onHide={() => setClaimDetail(false)} modal draggable={false}
        style={{ width: "44rem", maxWidth: "96vw" }}
        header={<span className="flex items-center gap-2"><i className="pi pi-replay" style={{ color: "#b45309" }} /> Health Card money — {toISODate(date || new Date())}</span>}>
        <div className="space-y-3">
          <div className="rounded-lg p-3 text-sm" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
            Refunds are paid back to patients whose card was not active when they were treated. That cash
            left the drawer today but was <b>never today&apos;s takings</b> — it is not counted in any desk&apos;s
            expected cash, so a desk is never short because of it.
          </div>

          <div className="flex gap-3 flex-wrap">
            <div className="card p-3 flex-1 min-w-[12rem]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Refunded today</div>
              <div className="text-xl font-extrabold" style={{ color: "#b45309" }}>− {pkr(claimDay?.refundsPaid || 0)}</div>
              <div className="text-[11px] text-gray-500">{claimDay?.refundCount || 0} refund(s) · cash out</div>
            </div>
            <div className="card p-3 flex-1 min-w-[12rem]">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">Held against inactive cards</div>
              <div className="text-xl font-extrabold" style={{ color: "#0369a1" }}>{pkr(claimDay?.patientFundedAmount || 0)}</div>
              <div className="text-[11px] text-gray-500">in the drawer now · refundable once the scheme pays</div>
            </div>
          </div>

          <DataTable value={claimDay?.refunds || []} size="small" showGridlines
            emptyMessage="No refunds were paid on this day.">
            <Column header="Voucher" style={{ width: "8rem" }}
              body={(r) => <span className="font-mono text-xs">{r.claimRef}</span>} />
            <Column header="Patient" body={(r) => <span className="truncate">{r.patient}</span>} />
            <Column header="Visit" style={{ width: "8rem" }}
              body={(r) => <span className="text-xs text-gray-500">{r.visitDate || "—"}</span>} />
            <Column header="Slip" style={{ width: "7rem" }}
              body={(r) => <span className="text-xs text-gray-500">{r.slipRef || "—"}</span>} />
            <Column header="Paid by" style={{ width: "10rem" }}
              body={(r) => <span className="text-xs text-gray-500">{r.by || "—"}</span>} />
            <Column header="Amount" style={{ width: "7rem", textAlign: "right" }}
              body={(r) => <b style={{ color: "#b45309" }}>{pkr(r.amount)}</b>} />
          </DataTable>
        </div>
      </Dialog>


      {/* Full-width staff table */}
      <div className="card">
        <DataTable header={tableHeader} value={rows} dataKey="key" size="small" showGridlines stripedRows rowHover
          emptyMessage="No cash was collected on this day." paginator={rows.length > 12} rows={12}>
          <Column header="#" body={(r, o) => o.rowIndex + 1} style={{ width: "3rem" }} />
          <Column field="name" header="Staff" body={(r) => <span className="font-medium">{r.name}</span>} style={{ minWidth: "11rem" }} />
          <Column field="count" header="Visits" style={{ width: "5rem" }} />
          <Column header="Cash collected" body={(r) => pkr(r.cash)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          {/* Money that never passed through their hands — shown so nobody expects it back from them. */}
          <Column header="Card pays" style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }}
            body={(r) => ((Number(r.program) || 0) > 0.5
              ? <span style={{ color: "#0369a1" }}>{pkr(r.program)}</span>
              : <span className="text-gray-300">—</span>)} />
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
      {historyDialog}

      {/* Always-mounted hidden copy for printing */}
      <div style={{ position: "absolute", left: "-99999px", top: 0, width: "190mm" }} aria-hidden="true">
        <div ref={closingRef}>{closingDoc(false)}</div>
      </div>

      <PagePrintDialog visible={formDialogOpen} onHide={() => setFormDialogOpen(false)}
        html={closingRef.current?.innerHTML} filename={`Daily-Closing-${iso}.pdf`} title="Daily Cash Closing" />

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
