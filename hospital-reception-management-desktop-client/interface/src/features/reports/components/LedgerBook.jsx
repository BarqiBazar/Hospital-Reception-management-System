import { useState, useEffect, useContext, useMemo, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { SelectButton } from "primereact/selectbutton";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { InputSwitch } from "primereact/inputswitch";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { TabView, TabPanel } from "primereact/tabview";
import { useLedger } from "../hooks/useLedger";
import { useStaff } from "@/features/staff/hooks/useStaff";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { BrandedLoader } from "@/components";
import { ProgressLoader } from "@/components/common/ProgressLoader";
import { printElement } from "@/utils/printReceipt";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SettlementReceipt } from "./SettlementReceipt";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const fmtWhen = (s) => { if (!s) return "—"; try { return new Date(s).toLocaleString(); } catch { return s; } };
const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

const KIND = {
  shortfall:  { label: "Shortfall",  severity: "danger" },
  excess:     { label: "Excess",     severity: "warning" },
  settlement: { label: "Settlement", severity: "success" },
  adjustment: { label: "Adjustment", severity: "info" },
};

const PERIOD_MODES = [
  { label: "Daily", value: "day" },
  { label: "Monthly", value: "month" },
  { label: "Yearly", value: "year" },
  { label: "Custom", value: "custom" },
];

const balanceTag = (b) => {
  if (Math.abs(b) < 0.5) return <span className="text-green-600 font-medium">Clear</span>;
  return b > 0
    ? <Tag value={`Owes ${pkr(b)}`} severity="danger" rounded />
    : <Tag value={`Credit ${pkr(-b)}`} severity="info" rounded />;
};

const computePeriod = (mode, anchor, range) => {
  const a = anchor || new Date();
  if (mode === "month") return { startDate: toISODate(new Date(a.getFullYear(), a.getMonth(), 1)), endDate: toISODate(new Date(a.getFullYear(), a.getMonth() + 1, 0)) };
  if (mode === "year") return { startDate: toISODate(new Date(a.getFullYear(), 0, 1)), endDate: toISODate(new Date(a.getFullYear(), 11, 31)) };
  if (mode === "custom") { const s = range?.[0] || a; const e = range?.[1] || range?.[0] || a; return { startDate: toISODate(s), endDate: toISODate(e) }; }
  return { startDate: toISODate(a), endDate: toISODate(a) };
};

// Small stat tile used by the summary cards.
const Stat = ({ label, value, tone = "#334155", hint }) => (
  <div className="rounded-lg p-3 border" style={{ borderColor: "#e5e7eb", background: "#fff" }}>
    <div className="text-xs text-gray-500">{label}</div>
    <div className="text-lg font-bold" style={{ color: tone }}>{value}</div>
    {hint ? <div className="text-[11px] text-gray-400 mt-0.5">{hint}</div> : null}
  </div>
);

// The period controls — mode buttons + a picker whose view matches the mode.
const PeriodBar = ({ mode, setMode, anchor, setAnchor, range, setRange, label }) => (
  <div className="flex flex-wrap items-center gap-2">
    <SelectButton value={mode} onChange={(e) => e.value && setMode(e.value)} options={PERIOD_MODES} />
    {mode === "custom" ? (
      <Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput dateFormat="dd M yy" showButtonBar placeholder="Pick a range" maxDate={new Date()} />
    ) : (
      <Calendar value={anchor} onChange={(e) => setAnchor(e.value || new Date())}
        view={mode === "day" ? "date" : mode} dateFormat={mode === "year" ? "yy" : mode === "month" ? "mm/yy" : "dd M yy"}
        showButtonBar maxDate={new Date()} />
    )}
    {label ? <span className="text-xs text-gray-400 ml-1">{label}</span> : null}
  </div>
);

// One entries table — reused by the employee dialog and the receptionist self-view.
const EntriesTable = ({ entries, canDelete, onDelete }) => {
  const kindBody = (e) => { const k = KIND[e.kind] || { label: e.kind, severity: "secondary" }; return <Tag value={k.label} severity={k.severity} rounded />; };
  const effectBody = (e) => {
    const d = Number(e.delta) || 0;
    if (Math.abs(d) < 0.5) return <span className="text-gray-400">settled same day</span>;
    return <span className={`font-semibold ${d > 0 ? "text-red-600" : "text-green-600"}`}>{d > 0 ? "+" : "−"}{pkr(Math.abs(d))}</span>;
  };
  return (
    <DataTable value={entries} dataKey="_id" size="small" showGridlines stripedRows rowHover paginator={entries.length > 10} rows={10}
      emptyMessage="No ledger entries in this period.">
      <Column header="Date" body={(e) => fmtDate(e.date)} style={{ minWidth: "7rem" }} />
      <Column header="Type" body={kindBody} />
      <Column header="Amount" body={(e) => pkr(e.amount)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
      <Column header="Effect on balance" body={effectBody} style={{ minWidth: "9rem" }} />
      <Column header="Note" body={(e) => e.note || (e.reasonCode ? e.reasonCode : "—")} style={{ minWidth: "10rem" }} />
      <Column header="Source" body={(e) => <span className="text-xs text-gray-500">{e.source === "closing" ? "Day closing" : "Manual"}</span>} />
      <Column header="By" body={(e) => <span className="text-xs text-gray-500">{e.createdBy?.name || "—"}</span>} />
      {canDelete && (
        <Column header="" body={(e) => (e.source === "manual"
          ? <Button icon="pi pi-trash" text rounded size="small" severity="danger" onClick={() => onDelete(e)} tooltip="Remove entry" tooltipOptions={{ position: "top" }} />
          : null)} style={{ width: "3rem" }} />
      )}
    </DataTable>
  );
};

// Balance as coloured text: owed = red, credit = blue, settled = green.
const balText = (n) => {
  const v = Number(n) || 0;
  if (Math.abs(v) < 0.5) return <span className="text-green-600">Clear</span>;
  return v > 0
    ? <span className="text-red-600 font-semibold">{pkr(v)}</span>
    : <span className="text-blue-600 font-semibold">-{pkr(-v)}</span>;
};

const STATUS_TAG = {
  short:    { label: "Short — carried", severity: "danger" },
  excess:   { label: "Excess",          severity: "warning" },
  settled:  { label: "Settled",         severity: "success" },
  cleared:  { label: "Handed over",     severity: "success" },
  adjusted: { label: "Adjusted",        severity: "info" },
  none:     { label: "—",               severity: "secondary" },
};

const STATUS_LABEL = { short: "Short — carried", excess: "Excess", settled: "Settled", cleared: "Handed over", adjusted: "Adjusted", none: "—" };
const csvEscape = (c) => `"${`${c ?? ""}`.replace(/"/g, '""')}"`;
const downloadCsv = (filename, matrix) => {
  const csv = matrix.map((r) => r.map(csvEscape).join(",")).join("\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a"); a.href = url; a.download = filename; a.click(); URL.revokeObjectURL(url);
};
const balPrint = (n) => (Math.abs(n) < 0.5 ? "Clear" : n > 0 ? `${pkr(n)} owed` : `${pkr(-n)} cr`);

// Inline-styled printable passbook (Tailwind classes don't apply in the offscreen print window).
const DaybookPrintable = ({ data, title, subtitle, settings }) => {
  const rows = data?.rows || [];
  const th = { border: "1px solid #111", padding: "5px 7px", fontSize: 11, fontWeight: 700, background: "#f1f5f9" };
  const td = { border: "1px solid #111", padding: "5px 7px", fontSize: 11 };
  return (
    <div style={{ fontFamily: "'Segoe UI','Arial',sans-serif", color: "#111", width: "100%" }}>
      <div style={{ textAlign: "center", marginBottom: 8 }}>
        <div style={{ fontSize: 16, fontWeight: 800 }}>{settings?.clinicName || "Hospital"}</div>
        <div style={{ fontSize: 12, fontWeight: 700, letterSpacing: "0.08em", marginTop: 2 }}>EMPLOYEE CASH LEDGER</div>
        <div style={{ fontSize: 11 }}>{title}{subtitle ? ` · ${subtitle}` : ""}</div>
      </div>
      <div style={{ display: "flex", justifyContent: "space-between", fontSize: 12, margin: "6px 0" }}>
        <span>Brought forward: <b>{balPrint(data?.opening || 0)}</b></span>
        <span>Carried forward: <b>{balPrint(data?.closing || 0)}</b></span>
      </div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead><tr>
          <th style={{ ...th, textAlign: "left" }}>Date</th>
          <th style={{ ...th, textAlign: "right" }}>Collected</th>
          <th style={{ ...th, textAlign: "right" }}>Handed over</th>
          <th style={{ ...th, textAlign: "right" }}>Difference</th>
          <th style={{ ...th, textAlign: "right" }}>Carried in</th>
          <th style={{ ...th, textAlign: "right" }}>Balance c/f</th>
          <th style={{ ...th, textAlign: "left" }}>Status</th>
        </tr></thead>
        <tbody>
          {rows.length ? rows.map((r, i) => (
            <tr key={i}>
              <td style={td}>{fmtDate(r.date)}</td>
              <td style={{ ...td, textAlign: "right" }}>{pkr(r.collected)}</td>
              <td style={{ ...td, textAlign: "right" }}>{pkr(r.handedOver)}</td>
              <td style={{ ...td, textAlign: "right" }}>{pkr(r.variance)}</td>
              <td style={{ ...td, textAlign: "right" }}>{balPrint(r.opening)}</td>
              <td style={{ ...td, textAlign: "right" }}>{balPrint(r.closing)}</td>
              <td style={td}>{STATUS_LABEL[r.status] || "—"}</td>
            </tr>
          )) : <tr><td style={{ ...td, textAlign: "center" }} colSpan={7}>No activity in this period.</td></tr>}
        </tbody>
      </table>
      <SlipBrandFooter />
    </div>
  );
};

// The passbook: one row per date, with the previous day's balance carried into the next. CSV + Print.
const Daybook = ({ data, title, subtitle }) => {
  const { settings } = useSettings();
  const printRef = useRef(null);
  const rows = data?.rows || [];
  const statusBody = (r) => { const t = STATUS_TAG[r.status] || STATUS_TAG.none; return <Tag value={t.label} severity={t.severity} rounded />; };
  const exportCsv = () => {
    const header = ["Date", "Collected", "Handed over", "Difference", "Carried in", "Balance c/f", "Status"];
    const body = rows.map((r) => [r.date, r.collected, r.handedOver, r.variance, r.opening, r.closing, STATUS_LABEL[r.status] || "—"]);
    downloadCsv(`ledger-${(title || "employee").replace(/\s+/g, "-").toLowerCase()}.csv`, [header, ...body]);
  };
  const print = () => printElement(printRef.current, `Ledger ${title || ""}`);
  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 px-1">
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm">
          <span className="text-gray-600">Brought forward: {balText(data?.opening || 0)}</span>
          <span className="text-gray-600">Carried forward: {balText(data?.closing || 0)}</span>
        </div>
        <div className="flex gap-1">
          <Button label="CSV" icon="pi pi-download" size="small" text onClick={exportCsv} disabled={!rows.length} />
          <Button label="Print" icon="pi pi-print" size="small" text onClick={print} disabled={!rows.length} />
        </div>
      </div>
      <DataTable value={rows} dataKey="date" size="small" showGridlines stripedRows rowHover paginator={rows.length > 15} rows={15}
        emptyMessage="No activity in this period.">
        <Column header="Date" body={(r) => fmtDate(r.date)} style={{ minWidth: "7rem" }} />
        <Column header="Collected" body={(r) => pkr(r.collected)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
        <Column header="Handed over" body={(r) => pkr(r.handedOver)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
        <Column header="Difference" body={(r) => { const v = r.variance; const c = Math.abs(v) < 0.5 ? "text-green-600" : v < 0 ? "text-red-600" : "text-amber-600"; return <span className={`font-semibold ${c}`}>{pkr(v)}</span>; }} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
        <Column header="Carried in" body={(r) => balText(r.opening)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
        <Column header="Balance c/f" body={(r) => balText(r.closing)} style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
        <Column header="Status" body={statusBody} style={{ minWidth: "9rem" }} />
      </DataTable>
      <div style={{ position: "absolute", left: "-99999px", top: 0, width: "190mm" }} aria-hidden="true">
        <div ref={printRef}><DaybookPrintable data={data} title={title} subtitle={subtitle} settings={settings} /></div>
      </div>
    </div>
  );
};

/**
 * Ledger Book — a receptionist's cash account. For a chosen period (daily / monthly / yearly / custom)
 * it shows how much they COLLECTED (token/fee cash), how much they HANDED OVER at day-close, and what
 * still REMAINS owed. Management mode (accountant / MS / Super Admin) lists every employee and lets the
 * accountant record settlements/adjustments; `selfMode` is the receptionist's own read-only view.
 */
export const LedgerBook = ({ selfMode = false }) => {
  const { getSummary, getLedger, getStatement, getDaybook, postEntry, deleteEntry, isSaving } = useLedger();
  const { getAllStaff } = useStaff();
  const { staffRole, isAdmin } = useAuth();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const canManage = !selfMode && (isAdmin || staffRole === "accountant" || staffRole === "admin");

  // period filter
  const [mode, setMode] = useState("month");
  const [anchor, setAnchor] = useState(new Date());
  const [range, setRange] = useState(null);
  const period = useMemo(() => computePeriod(mode, anchor, range), [mode, anchor, range]);
  const periodLabel = period.startDate === period.endDate ? fmtDate(period.startDate) : `${fmtDate(period.startDate)} – ${fmtDate(period.endDate)}`;

  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState([]);          // cumulative outstanding per staff
  const [statement, setStatement] = useState({ rows: [], totals: { collected: 0, handedOver: 0, variance: 0, outstanding: 0 } });
  const [staffList, setStaffList] = useState([]);
  const [selfDaybook, setSelfDaybook] = useState({ rows: [], opening: 0, closing: 0 });

  // filters (management)
  const [search, setSearch] = useState("");
  const [owingOnly, setOwingOnly] = useState(false);
  const [selected, setSelected] = useState([]); // bulk selection

  // employee drill-in dialog
  const [openStaff, setOpenStaff] = useState(null);
  const [entries, setEntries] = useState([]);
  const [empDaybook, setEmpDaybook] = useState({ rows: [], opening: 0, closing: 0 });
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [form, setForm] = useState({ kind: "settlement", amount: null, direction: "decrease", note: "" });
  const [showAddEntry, setShowAddEntry] = useState(false);

  // settlement acknowledgement receipt
  const [receipt, setReceipt] = useState(null);
  const receiptRef = useRef(null);

  // quick "record payment" dialog + inline row expansion (per-employee daybook)
  const [payTarget, setPayTarget] = useState(null);
  const [payAmt, setPayAmt] = useState(null);
  const [payNote, setPayNote] = useState("");
  const [expandedRows, setExpandedRows] = useState(null);
  const [expData, setExpData] = useState({}); // staffId -> daybook

  const loadSummary = async () => {
    const s = await getSummary();
    setSummary((s?.summary || []).slice());
  };
  const loadStatement = async () => {
    const st = await getStatement({ startDate: period.startDate, endDate: period.endDate });
    setStatement(st || { rows: [], totals: { collected: 0, handedOver: 0, variance: 0, outstanding: 0 } });
  };
  const loadSelf = async () => {
    const [st, db] = await Promise.all([
      getStatement({ startDate: period.startDate, endDate: period.endDate }),
      getDaybook({ startDate: period.startDate, endDate: period.endDate }),
    ]);
    setStatement(st || { rows: [], totals: { collected: 0, handedOver: 0, variance: 0, outstanding: 0 } });
    setSelfDaybook(db || { rows: [], opening: 0, closing: 0 });
  };

  const load = async () => {
    setLoading(true);
    try {
      if (selfMode) {
        await loadSelf();
      } else {
        await Promise.all([loadSummary(), loadStatement()]);
        const raw = await getAllStaff();
        const list = Array.isArray(raw) ? raw : (raw?.staff || raw?.data || []);
        setStaffList(list.filter((u) => u && u._id));
      }
    } finally {
      setLoading(false);
    }
  };

  // Silent refresh (no full-page loader) — used right after a settlement so the table shows real data.
  const refresh = async () => {
    if (selfMode) { await loadSelf(); return; }
    await Promise.all([loadSummary(), loadStatement()]);
  };

  useEffect(() => { load(); /* eslint-disable-next-line react-hooks/exhaustive-deps */ }, [selfMode, period.startDate, period.endDate]);
  useLiveRefresh(["ledger", "closings"], () => { if (selfMode) loadSelf(); else { loadSummary(); loadStatement(); if (openStaff) openEmployee(openStaff); } });

  const balances = useMemo(() => { const m = {}; summary.forEach((s) => { m[s.staffId] = s.outstanding; }); return m; }, [summary]);
  const stmtByStaff = useMemo(() => { const m = {}; (statement.rows || []).forEach((r) => { m[r.staffId] = r; }); return m; }, [statement]);

  // Management rows: every receptionist, merged with the period statement + cumulative outstanding.
  const rows = useMemo(() => {
    if (selfMode) return [];
    const byId = {};
    const put = (id, name) => { if (!byId[id]) byId[id] = { staffId: id, staffName: name || "Unknown", collected: 0, handedOver: 0, variance: 0, outstanding: 0 }; return byId[id]; };
    (statement.rows || []).forEach((r) => { const row = put(r.staffId, r.staffName); row.collected = r.collected; row.handedOver = r.handedOver; row.variance = r.variance; });
    summary.forEach((s) => { put(s.staffId, s.staffName); });
    staffList.forEach((u) => { if (u.staffRole && u.staffRole !== "receptionist") return; const row = put(u._id, u.name || u.username || "Unknown"); if (u.name) row.staffName = u.name; });
    const byIdSum = {}; summary.forEach((s) => { byIdSum[s.staffId] = s; });
    Object.values(byId).forEach((r) => {
      const s = byIdSum[r.staffId];
      r.outstanding = Number(balances[r.staffId]) || 0;
      r.agingDays = s?.agingDays || 0;
      r.entriesCount = s?.entries || 0;
      r.lastEntryAt = s?.lastEntryAt || "";
    });
    return Object.values(byId).sort((a, b) => b.outstanding - a.outstanding || b.collected - a.collected || a.staffName.localeCompare(b.staffName));
  }, [statement, summary, staffList, balances, selfMode]);

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => (!owingOnly || r.outstanding > 0.5) && (!q || (r.staffName || "").toLowerCase().includes(q)));
  }, [rows, search, owingOnly]);

  const openEmployee = async (s) => {
    setOpenStaff({ staffId: s.staffId, staffName: s.staffName });
    setForm({ kind: "settlement", amount: null, direction: "decrease", note: "" });
    setShowAddEntry(false);
    setEntriesLoading(true);
    try {
      const [d, db] = await Promise.all([
        getLedger({ staff: s.staffId }),
        getDaybook({ staff: s.staffId, startDate: period.startDate, endDate: period.endDate }),
      ]);
      setEntries(d?.entries || []);
      setEmpDaybook(db || { rows: [], opening: 0, closing: 0 });
    } finally {
      setEntriesLoading(false);
    }
  };

  // Re-pull the open employee's daybook when the period changes.
  useEffect(() => {
    if (openStaff) getDaybook({ staff: openStaff.staffId, startDate: period.startDate, endDate: period.endDate }).then((db) => setEmpDaybook(db || { rows: [], opening: 0, closing: 0 }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [period.startDate, period.endDate]);

  const currentBalance = openStaff ? (Number(balances[openStaff.staffId]) || 0) : 0;
  const openStmt = openStaff ? stmtByStaff[openStaff.staffId] : null;

  // Record a settlement/adjustment, refresh, and pop the acknowledgement receipt.
  const recordAndReceipt = async ({ staffId, staffName, amount, kind = "settlement", direction = "decrease", note = "" }) => {
    const before = Number(balances[staffId]) || 0;
    const res = await postEntry({ staffId, staffName, kind, amount, direction, note });
    const delta = kind === "settlement" ? -amount : (direction === "increase" ? amount : -amount);
    const after = Math.round((before + delta) * 100) / 100;
    await refresh();
    setReceipt({ staffName, amount, balanceBefore: before, balanceAfter: after, note, receivedBy: res?.entry?.createdBy?.name || "", date: new Date().toISOString(), kind });
  };

  const submitEntry = async () => {
    const amount = Number(form.amount) || 0;
    if (!(amount > 0)) { showGlobalToast({ severity: "warn", summary: "Enter an amount", detail: "A positive amount is required.", life: 3000 }); return; }
    try {
      await recordAndReceipt({ staffId: openStaff.staffId, staffName: openStaff.staffName, kind: form.kind, amount, direction: form.direction, note: form.note });
      showGlobalToast({ severity: "success", summary: "Recorded", detail: `${KIND[form.kind]?.label} of ${pkr(amount)} for ${openStaff.staffName}.`, life: 2500 });
      await openEmployee(openStaff);
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not record the entry", life: 3500 });
    }
  };

  // One-click: mark a single employee fully collected (clears what they owe) + receipt.
  const quickSettle = (r) => confirmDialog({
    message: `Mark ${r.staffName} as fully collected? This clears the ${pkr(r.outstanding)} they owe and prints a receipt.`,
    header: "Mark fully collected", icon: "pi pi-check-circle", acceptClassName: "p-button-success", acceptLabel: "Mark collected",
    accept: async () => {
      try {
        await recordAndReceipt({ staffId: r.staffId, staffName: r.staffName, kind: "settlement", amount: r.outstanding, note: "Marked fully collected" });
        showGlobalToast({ severity: "success", summary: "Collected", detail: `${pkr(r.outstanding)} received from ${r.staffName}.`, life: 2500 });
      } catch (e) {
        showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not settle", life: 3500 });
      }
    },
  });

  // Bulk: mark every selected owing employee fully collected in one action (no per-person receipt).
  const markCollectedBulk = () => {
    const targets = (selected || []).filter((r) => r.outstanding > 0.5);
    if (!targets.length) { showGlobalToast({ severity: "warn", summary: "Nothing to collect", detail: "None of the selected employees owe anything.", life: 3000 }); return; }
    const total = targets.reduce((s, r) => s + r.outstanding, 0);
    confirmDialog({
      message: `Mark ${targets.length} employee(s) as fully collected? This clears a total of ${pkr(total)} owed.`,
      header: "Mark fully collected", icon: "pi pi-check-circle", acceptClassName: "p-button-success", acceptLabel: "Collect all",
      accept: async () => {
        try {
          for (const r of targets) {
            await postEntry({ staffId: r.staffId, staffName: r.staffName, kind: "settlement", amount: r.outstanding, note: "Marked fully collected (bulk)" });
          }
          await refresh(); setSelected([]);
          showGlobalToast({ severity: "success", summary: "Collected", detail: `${targets.length} employee(s) settled · ${pkr(total)}.`, life: 3000 });
        } catch (e) {
          showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not settle all", life: 3500 });
        }
      },
    });
  };

  // Automation: settle EVERY owing employee at once.
  const settleAllOwing = () => {
    const targets = rows.filter((r) => r.outstanding > 0.5);
    if (!targets.length) { showGlobalToast({ severity: "info", summary: "Nothing owed", detail: "No employee has an outstanding balance.", life: 2500 }); return; }
    const total = targets.reduce((s, r) => s + r.outstanding, 0);
    confirmDialog({
      message: `Mark ALL ${targets.length} owing employee(s) as fully collected? This clears ${pkr(total)} in total.`,
      header: "Settle all owing", icon: "pi pi-check-circle", acceptClassName: "p-button-success", acceptLabel: "Collect all",
      accept: async () => {
        try {
          for (const r of targets) await postEntry({ staffId: r.staffId, staffName: r.staffName, kind: "settlement", amount: r.outstanding, note: "Marked fully collected (settle all)" });
          await refresh(); setSelected([]);
          showGlobalToast({ severity: "success", summary: "All settled", detail: `${targets.length} employee(s) · ${pkr(total)}.`, life: 3000 });
        } catch (e) { showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not settle all", life: 3500 }); }
      },
    });
  };

  // Export the whole employee-ledger summary to CSV.
  const exportSummaryCsv = () => {
    const header = ["Employee", "Collected", "Handed over", "Difference", "Overdue (days)", "Remaining owed", "Entries", "Last activity"];
    const esc = (c) => `"${`${c ?? ""}`.replace(/"/g, '""')}"`;
    const body = filteredRows.map((r) => [
      r.staffName, r.collected, r.handedOver, r.variance, r.outstanding > 0.5 ? r.agingDays : 0,
      r.outstanding > 0.5 ? r.outstanding : (r.outstanding < -0.5 ? `-${Math.abs(r.outstanding)} (credit)` : 0),
      r.entriesCount || 0, r.lastEntryAt ? new Date(r.lastEntryAt).toLocaleString() : "",
    ]);
    const csv = [header, ...body].map((row) => row.map(esc).join(",")).join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
    const a = document.createElement("a"); a.href = url; a.download = `employee-ledger-${period.startDate}_to_${period.endDate}.csv`; a.click();
    URL.revokeObjectURL(url);
  };

  // Quick partial/full payment dialog.
  const openPay = (r) => { setPayTarget(r); setPayAmt(r.outstanding > 0.5 ? r.outstanding : null); setPayNote(""); };
  const submitPay = async () => {
    const amount = Number(payAmt) || 0;
    if (!(amount > 0)) { showGlobalToast({ severity: "warn", summary: "Enter an amount", detail: "How much did they pay?", life: 3000 }); return; }
    try {
      await recordAndReceipt({ staffId: payTarget.staffId, staffName: payTarget.staffName, kind: "settlement", amount, note: payNote || "Payment received" });
      setPayTarget(null);
      showGlobalToast({ severity: "success", summary: "Payment recorded", detail: `${pkr(amount)} from ${payTarget.staffName}.`, life: 2500 });
    } catch (e) { showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not record", life: 3500 }); }
  };

  // Lazy-load the employee's daybook when a row is expanded (inline detail).
  const onRowExpand = async (e) => {
    const r = e.data;
    if (expData[r.staffId]) return;
    const db = await getDaybook({ staff: r.staffId, startDate: period.startDate, endDate: period.endDate });
    setExpData((prev) => ({ ...prev, [r.staffId]: db || { rows: [], opening: 0, closing: 0 } }));
  };

  const removeEntry = (e) => confirmDialog({
    message: `Remove this ${KIND[e.kind]?.label || "entry"} of ${pkr(e.amount)}? This changes the balance.`,
    header: "Remove ledger entry", icon: "pi pi-exclamation-triangle", acceptClassName: "p-button-danger",
    accept: async () => {
      try { await deleteEntry(e._id); await refresh(); if (openStaff) await openEmployee(openStaff); }
      catch (err) { showGlobalToast({ severity: "error", summary: "Failed", detail: err?.response?.data?.message || "Could not remove", life: 3500 }); }
    },
  });

  if (loading) return (
    <div className="card p-6">
      {mode === "year" || mode === "custom"
        ? <ProgressLoader title="Loading the ledger…" expectedMs={mode === "year" ? 4000 : 2000}
            stages={[{ at: 0, text: "Reading collections & handovers…" }, { at: 55, text: "Computing balances…" }, { at: 85, text: "Building the daily passbook…" }]} done={!loading} />
        : <BrandedLoader label="Loading ledger…" />}
    </div>
  );

  // -------- Receptionist self-view --------
  if (selfMode) {
    const s = statement.rows?.[0] || { collected: 0, handedOver: 0, variance: 0, outstanding: 0 };
    const remaining = Number(statement.totals?.outstanding ?? s.outstanding) || 0;
    return (
      <div className="w-full space-y-4">
        <div className="card p-4 flex flex-wrap items-center gap-3">
          <div className="flex items-center gap-2"><i className="pi pi-wallet" style={{ color: "#2563eb", fontSize: "1.2rem" }} /><span className="text-xl font-bold">My Ledger</span></div>
          <div className="ml-auto"><PeriodBar mode={mode} setMode={setMode} anchor={anchor} setAnchor={setAnchor} range={range} setRange={setRange} /></div>
        </div>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <Stat label="Collected" value={pkr(s.collected)} tone="#2563eb" hint={periodLabel} />
          <Stat label="Handed over" value={pkr(s.handedOver)} tone="#16a34a" hint="given to accountant" />
          <Stat label="Difference (period)" value={pkr(s.variance)} tone={s.variance < -0.5 ? "#dc2626" : s.variance > 0.5 ? "#b45309" : "#16a34a"} hint={s.variance < 0 ? "short" : s.variance > 0 ? "excess" : "balanced"} />
          <Stat label="Remaining owed" value={remaining > 0.5 ? pkr(remaining) : "Clear"} tone={remaining > 0.5 ? "#dc2626" : "#16a34a"} hint="your current balance" />
        </div>
        <div className="card p-3">
          <div className="flex items-center justify-between mb-2">
            <span className="font-semibold text-sm">Daily ledger</span>
            <span className="text-xs text-gray-400">{periodLabel}</span>
          </div>
          <p className="text-xs text-gray-500 mb-2">
            Each row is a day: what you <b>collected</b>, what you <b>handed over</b>, and the <b>balance carried forward</b> to the next day. An unrecovered shortfall stays as an amount owed until settled.
          </p>
          <Daybook data={selfDaybook} title="My Ledger" subtitle={periodLabel} />
        </div>
      </div>
    );
  }

  // -------- Management view --------
  const totals = statement.totals || { collected: 0, handedOver: 0, variance: 0, outstanding: 0 };
  const owingCount = rows.filter((r) => r.outstanding > 0.5).length;
  const duesOwed = rows.reduce((s, r) => s + Math.max(0, r.outstanding), 0);   // what staff owe the hospital
  const creditTotal = rows.reduce((s, r) => s + Math.max(0, -r.outstanding), 0); // what the hospital holds for staff
  const selectedOwing = (selected || []).filter((r) => r.outstanding > 0.5).length;

  const initials = (n) => (n || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
  const employeeBody = (r) => (
    <div className="flex items-center gap-2">
      <span className="flex items-center justify-center h-8 w-8 rounded-full text-white text-xs font-bold shrink-0"
        style={{ background: r.outstanding > 0.5 ? "linear-gradient(135deg,#ef4444,#b91c1c)" : "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(r.staffName)}</span>
      <div className="min-w-0">
        <div className="font-medium truncate">{r.staffName}</div>
        <div className="text-[11px] text-gray-400">{r.entriesCount || 0} entr{r.entriesCount === 1 ? "y" : "ies"}</div>
      </div>
    </div>
  );
  const diffBody = (r) => { const v = r.variance; const c = Math.abs(v) < 0.5 ? "text-green-600" : v < 0 ? "text-red-600" : "text-amber-600"; return <span className={`font-semibold ${c}`}>{pkr(v)}</span>; };
  const overdueBody = (r) => { if (!(r.outstanding > 0.5) || !r.agingDays) return <span className="text-gray-300">—</span>; const sev = r.agingDays > 30 ? "danger" : r.agingDays > 7 ? "warning" : "info"; return <Tag value={`${r.agingDays}d`} severity={sev} rounded />; };
  const actionBody = (r) => (
    <div className="flex justify-center gap-1">
      <Button icon="pi pi-eye" rounded text size="small" tooltip="Details" tooltipOptions={{ position: "top" }} onClick={() => openEmployee(r)} />
      {canManage && r.outstanding > 0.5 && <Button icon="pi pi-wallet" rounded text size="small" severity="warning" tooltip="Record payment" tooltipOptions={{ position: "top" }} onClick={() => openPay(r)} />}
      {canManage && r.outstanding > 0.5 && <Button icon="pi pi-check-circle" rounded text size="small" severity="success" tooltip="Mark fully collected" tooltipOptions={{ position: "top" }} onClick={() => quickSettle(r)} />}
    </div>
  );

  const tableHeader = (
    <div className="flex flex-wrap items-center gap-2">
      <span className="font-semibold">Employees</span>
      <span className="text-xs text-gray-400">{selected.length ? `${selected.length} selected · ` : ""}{filteredRows.length} shown</span>
      <div className="ml-auto flex flex-wrap items-center gap-2">
        <span className="p-input-icon-left">
          <i className="pi pi-search" />
          <InputText value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search employee" />
        </span>
        <label className="flex items-center gap-2 text-sm text-gray-600">
          <InputSwitch checked={owingOnly} onChange={(e) => setOwingOnly(e.value)} /> Owing only
        </label>
        {canManage && selected.length > 0 && (
          <Button label={`Mark collected (${selectedOwing})`} icon="pi pi-check-circle" size="small" severity="success" onClick={markCollectedBulk} disabled={!selectedOwing} />
        )}
        {canManage && <Button label="Settle all owing" icon="pi pi-verified" size="small" outlined severity="success" onClick={settleAllOwing} disabled={!owingCount} />}
        <Button label="Export" icon="pi pi-download" size="small" text onClick={exportSummaryCsv} disabled={!filteredRows.length} />
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <ConfirmDialog />
      <div className="card p-4 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2"><i className="pi pi-book" style={{ color: "#2563eb", fontSize: "1.2rem" }} /><span className="text-xl font-bold">Employee Ledger</span></div>
        <div className="ml-auto flex items-center gap-2">
          <PeriodBar mode={mode} setMode={setMode} anchor={anchor} setAnchor={setAnchor} range={range} setRange={setRange} />
          <Button icon="pi pi-refresh" rounded outlined onClick={load} tooltip="Refresh" tooltipOptions={{ position: "bottom" }} />
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Stat label="Collected" value={pkr(totals.collected)} tone="#2563eb" hint={periodLabel} />
        <Stat label="Handed over" value={pkr(totals.handedOver)} tone="#16a34a" hint="received at closings" />
        <Stat label="Owed to hospital" value={duesOwed > 0.5 ? pkr(duesOwed) : "All clear"} tone={duesOwed > 0.5 ? "#dc2626" : "#16a34a"}
          hint={duesOwed > 0.5 ? `${owingCount} employee(s) owing` : (creditTotal > 0.5 ? `${pkr(creditTotal)} held in credit` : "nobody owes")} />
        <Stat label="Difference (period)" value={pkr(totals.variance)} tone={totals.variance < -0.5 ? "#dc2626" : totals.variance > 0.5 ? "#b45309" : "#16a34a"}
          hint={totals.variance < -0.5 ? "short" : totals.variance > 0.5 ? "extra" : "balanced"} />
      </div>

      <div className="card">
        <DataTable
          value={filteredRows}
          dataKey="staffId"
          size="small"
          showGridlines
          stripedRows
          rowHover
          removableSort
          paginator={filteredRows.length > 12}
          rows={12}
          rowsPerPageOptions={[12, 25, 50]}
          header={tableHeader}
          selection={selected}
          onSelectionChange={(e) => setSelected(e.value)}
          expandedRows={expandedRows}
          onRowToggle={(e) => setExpandedRows(e.data)}
          onRowExpand={onRowExpand}
          rowExpansionTemplate={(r) => (
            <div className="p-3" style={{ background: "#f8fafc" }}>
              <div className="text-xs font-semibold text-gray-500 mb-2">Daily ledger · {periodLabel}</div>
              <Daybook data={expData[r.staffId] || { rows: [], opening: 0, closing: 0 }} title={r.staffName} subtitle={periodLabel} />
            </div>
          )}
          emptyMessage="No employees found."
        >
          <Column expander headerStyle={{ width: "3rem" }} />
          {canManage && <Column selectionMode="multiple" headerStyle={{ width: "3rem" }} />}
          <Column header="#" body={(r, o) => o.rowIndex + 1} style={{ width: "3rem" }} />
          <Column field="staffName" header="Employee" body={employeeBody} sortable style={{ minWidth: "13rem" }} />
          <Column field="collected" header="Collected" body={(r) => pkr(r.collected)} sortable style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column field="handedOver" header="Handed over" body={(r) => pkr(r.handedOver)} sortable style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column field="variance" header="Difference" body={diffBody} sortable style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }} />
          <Column field="agingDays" header="Overdue" body={overdueBody} sortable style={{ width: "6rem" }} />
          <Column field="entriesCount" header="Entries" body={(r) => <span className="text-sm">{r.entriesCount || 0}</span>} sortable style={{ width: "5.5rem", textAlign: "center" }} headerStyle={{ textAlign: "center" }} />
          <Column header="Last activity" body={(r) => <span className="text-xs text-gray-500">{r.lastEntryAt ? fmtWhen(r.lastEntryAt) : "—"}</span>} style={{ minWidth: "9rem" }} />
          <Column field="outstanding" header="Remaining owed" body={(r) => balanceTag(r.outstanding)} sortable style={{ minWidth: "9rem" }} />
          <Column header="Actions" body={actionBody} style={{ width: "8rem", textAlign: "center" }} headerStyle={{ textAlign: "center" }} />
        </DataTable>
      </div>

      {/* Employee drill-in — overview, daily ledger, movements */}
      <Dialog
        header={(
          <div className="flex items-center gap-3">
            <span className="flex items-center justify-center h-9 w-9 rounded-full text-white text-sm font-bold shrink-0"
              style={{ background: currentBalance > 0.5 ? "linear-gradient(135deg,#ef4444,#b91c1c)" : "linear-gradient(135deg,#2563eb,#1e40af)" }}>{initials(openStaff?.staffName)}</span>
            <div className="leading-tight">
              <div className="font-bold">{openStaff?.staffName}</div>
              <div className="text-xs font-normal text-gray-500">Cash ledger · {periodLabel}</div>
            </div>
            <div className="ml-3">{balanceTag(currentBalance)}</div>
          </div>
        )}
        visible={!!openStaff} onHide={() => setOpenStaff(null)} style={{ width: "60rem", maxWidth: "96vw" }} modal maximizable>

        <div className="grid grid-cols-2 md:grid-cols-4 gap-2 mb-3">
          <Stat label="Collected" value={pkr(openStmt?.collected || 0)} tone="#2563eb" hint={periodLabel} />
          <Stat label="Handed over" value={pkr(openStmt?.handedOver || 0)} tone="#16a34a" />
          <Stat label="Difference" value={pkr(openStmt?.variance || 0)} tone={(openStmt?.variance || 0) < -0.5 ? "#dc2626" : (openStmt?.variance || 0) > 0.5 ? "#b45309" : "#16a34a"} />
          <Stat label="Remaining owed" value={currentBalance > 0.5 ? pkr(currentBalance) : "Clear"} tone={currentBalance > 0.5 ? "#dc2626" : "#16a34a"} hint="all-time balance" />
        </div>

        {/* Quick actions */}
        {canManage && (
          <div className="flex flex-wrap items-center gap-2 mb-3">
            {currentBalance > 0.5 && <Button label="Record payment" icon="pi pi-wallet" size="small" severity="warning" outlined onClick={() => { setOpenStaff(null); openPay({ staffId: openStaff.staffId, staffName: openStaff.staffName, outstanding: currentBalance }); }} />}
            {currentBalance > 0.5 && <Button label="Mark fully collected" icon="pi pi-check-circle" size="small" severity="success" onClick={() => { const st = { staffId: openStaff.staffId, staffName: openStaff.staffName, outstanding: currentBalance }; setOpenStaff(null); quickSettle(st); }} />}
            <Button label={showAddEntry ? "Hide adjustment" : "Settlement / adjustment"} icon={showAddEntry ? "pi pi-chevron-up" : "pi pi-plus"} size="small" text onClick={() => setShowAddEntry((s) => !s)} />
          </div>
        )}

        {/* Collapsible settlement / adjustment form */}
        {canManage && showAddEntry && (
          <div className="rounded-lg p-3 mb-3 border" style={{ borderColor: "#e5e7eb", background: "#f8fafc" }}>
            <div className="grid grid-cols-1 md:grid-cols-4 gap-2 items-end">
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Type</label>
                <Dropdown value={form.kind} options={[{ label: "Settlement (paid back)", value: "settlement" }, { label: "Adjustment", value: "adjustment" }]}
                  onChange={(e) => setForm((f) => ({ ...f, kind: e.value }))} className="w-full" />
              </div>
              {form.kind === "adjustment" && (
                <div>
                  <label className="block text-xs font-medium text-gray-500 mb-1">Direction</label>
                  <Dropdown value={form.direction} options={[{ label: "Increase owed", value: "increase" }, { label: "Decrease owed", value: "decrease" }]}
                    onChange={(e) => setForm((f) => ({ ...f, direction: e.value }))} className="w-full" />
                </div>
              )}
              <div>
                <label className="block text-xs font-medium text-gray-500 mb-1">Amount</label>
                <InputNumber value={form.amount} onValueChange={(e) => setForm((f) => ({ ...f, amount: e.value }))}
                  mode="currency" currency="PKR" currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} className="w-full" inputClassName="w-full" />
              </div>
              <div className={form.kind === "adjustment" ? "md:col-span-4" : "md:col-span-2"}>
                <label className="block text-xs font-medium text-gray-500 mb-1">Note</label>
                <InputText value={form.note} onChange={(e) => setForm((f) => ({ ...f, note: e.target.value }))} className="w-full" placeholder="e.g. cash returned in full" />
              </div>
            </div>
            <div className="flex justify-end mt-2">
              <Button label="Record" icon="pi pi-check" size="small" loading={isSaving} onClick={submitEntry} />
            </div>
          </div>
        )}

        {entriesLoading ? <BrandedLoader label="Loading entries…" /> : (
          <TabView>
            <TabPanel header="Daily ledger" leftIcon="pi pi-calendar mr-2">
              <Daybook data={empDaybook} title={openStaff?.staffName} subtitle={periodLabel} />
            </TabPanel>
            <TabPanel header={`All movements (${entries.length})`} leftIcon="pi pi-list mr-2">
              <EntriesTable entries={entries} canDelete={canManage} onDelete={removeEntry} />
            </TabPanel>
          </TabView>
        )}
      </Dialog>

      {/* Settlement acknowledgement receipt */}
      <Dialog header={<span className="flex items-center gap-2" style={{ color: "#16a34a" }}><i className="pi pi-check-circle" /> Payment recorded</span>}
        visible={!!receipt} onHide={() => setReceipt(null)} style={{ width: "26rem", maxWidth: "95vw" }} modal>
        <div className="flex items-center gap-2 mb-2">
          <Button label="Print receipt" icon="pi pi-print" size="small" onClick={() => printElement(receiptRef.current, "Settlement Receipt")} autoFocus />
          <Button label="Close" icon="pi pi-times" size="small" text severity="secondary" onClick={() => setReceipt(null)} />
        </div>
        <div className="rounded-lg" style={{ background: "#eef2f6", padding: 12 }}>
          <div className="bg-white mx-auto" style={{ maxWidth: 360, padding: "16px 18px", borderRadius: 6 }} ref={receiptRef}>
            <SettlementReceipt data={receipt} />
          </div>
        </div>
      </Dialog>

      {/* Quick record-payment (partial or full) */}
      <Dialog header={<span className="flex items-center gap-2"><i className="pi pi-wallet" /> Record payment — {payTarget?.staffName}</span>}
        visible={!!payTarget} onHide={() => setPayTarget(null)} style={{ width: "26rem", maxWidth: "95vw" }} modal>
        <div className="space-y-3">
          <div className="rounded-lg p-2.5 flex items-center justify-between" style={{ background: "#fef2f2" }}>
            <span className="text-sm font-medium text-gray-600">Currently owes</span>
            <span className="font-bold text-red-600">{pkr(payTarget?.outstanding || 0)}</span>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">Amount received</label>
            <div className="flex items-center gap-2">
              <InputNumber value={payAmt} onValueChange={(e) => setPayAmt(e.value)} mode="currency" currency="PKR" currencyDisplay="code"
                locale="en-PK" minFractionDigits={0} maxFractionDigits={0} className="flex-1" inputClassName="w-full" autoFocus />
              <Button label="Full" size="small" text onClick={() => setPayAmt(payTarget?.outstanding || 0)} />
            </div>
          </div>
          <div>
            <label className="block text-xs font-medium text-gray-500 mb-1">Note (optional)</label>
            <InputText value={payNote} onChange={(e) => setPayNote(e.target.value)} className="w-full" placeholder="e.g. paid in cash" />
          </div>
          <div className="flex justify-end gap-2">
            <Button label="Cancel" severity="secondary" outlined onClick={() => setPayTarget(null)} />
            <Button label="Record & receipt" icon="pi pi-check" loading={isSaving} onClick={submitPay} />
          </div>
        </div>
      </Dialog>
    </div>
  );
};

export default LedgerBook;
