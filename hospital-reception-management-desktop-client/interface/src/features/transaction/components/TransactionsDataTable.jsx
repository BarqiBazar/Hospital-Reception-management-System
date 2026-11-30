import { useState, useEffect, useContext, useMemo, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { Dialog } from "primereact/dialog";
import { InputTextarea } from "primereact/inputtextarea";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { InputText } from "primereact/inputtext";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { OverlayPanel } from "primereact/overlaypanel";
import { Chip } from "primereact/chip";
import { Message } from "primereact/message";
import { Tag } from "primereact/tag";
import { normalizePatientTypes } from "@/features/settings/utils/patientBilling";

import { useAuth } from "@/hooks/useAuth";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useTransaction } from "../hooks/useTransaction";
import { ViewTransactionsDialog } from "./ViewTransactionDialog";
import { RefundDialog } from "./RefundDialog";
import { ReceiptModal } from "@/features/feecollection/components/ReceiptModal";
import { OutDoorTicket } from "@/features/feecollection/components/OutDoorTicket";
import { PatientHistorySheet } from "@/features/feecollection/components/PatientHistorySheet";
import { LabTicket } from "@/features/feecollection/components/LabTicket";
import { CollectBalanceDialog } from "@/features/feecollection/components/CollectBalanceDialog";
import { outstandingOf, receivedOf, dueStateOf, mayTakeMoney } from "@/utils/balance";
import { attachReportLink } from "@/utils/reportLink";
import { printTransactionSlip } from "@/features/feecollection/printSlip";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useStaff } from "../../staff/hooks/useStaff";
import { TransactionsReportBar } from "./TransactionsReportBar";
import { referredByText, referredByTitle } from "@/features/lm/utils/referredBy";

const money = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

/**
 * What a card scheme owes on this visit. Stored on new transactions as `fee.programme`; older rows
 * predate the split, so fall back to the method they were recorded under.
 */
const cardOwed = (t) => {
  if (t?.fee?.programme != null) return Number(t.fee.programme) || 0;
  return (t?.paymentMethod === "health_card") ? (Number(t.grandTotal ?? t.fee?.total) || 0) : 0;
};

const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist OPD", laboratory: "Laboratory" };
const DESK_TONE = { general: "info", emergency: "danger", specialist: "warning", laboratory: "success" };

// The windows the ledger is actually looked at through. Each returns [from, to] as whole local days —
// the server filters on YYYY-MM-DD, so the time of day never matters here.
const dayStart = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const daysAgo = (n) => { const x = dayStart(new Date()); x.setDate(x.getDate() - n); return x; };
const QUICK_RANGES = [
  { label: "Today", build: () => [dayStart(new Date()), dayStart(new Date())] },
  { label: "Yesterday", build: () => [daysAgo(1), daysAgo(1)] },
  { label: "Last 7 days", build: () => [daysAgo(6), dayStart(new Date())] },
  { label: "Last 30 days", build: () => [daysAgo(29), dayStart(new Date())] },
  { label: "This month", build: () => { const n = new Date(); return [dayStart(new Date(n.getFullYear(), n.getMonth(), 1)), dayStart(n)]; } },
];

export const TransactionsDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { settings } = useSettings();

  // table data
  const [transactions, setTransactions] = useState([]);
  const [totalTransactions, setTotalTransactions] = useState(0);
  const [transactionsCount, setTransactionsCount] = useState(0);
  // The server stops counting a very large filtered range once it has enough for the paginator (an
  // exact count means re-reading the whole range). True = "at least this many" — rows stay exact.
  const [countIsCapped, setCountIsCapped] = useState(false);

  // dialogs/state
  const [viewTransaction, setViewTransaction] = useState(null);
  const [reprint, setReprint] = useState(null); // transaction whose slip/token is previewed before printing
  const [directPrint, setDirectPrint] = useState(null); // transaction being printed straight to the printer
  const printRef = useRef(null);
  const [preparing, setPreparing] = useState(null); // id whose report link is being fetched before printing

  const quickPrint = async (row) => {
    setPreparing(row._id);
    const { transaction, warning } = await attachReportLink(row, settings);   // laboratory: the report link must be on the slip
    if (warning) showGlobalToast({ severity: "warn", summary: "No report QR", detail: warning, life: 6000 });
    setPreparing(null);
    setDirectPrint(transaction);
  };

  // One-click token reprint: render the slip off-screen, then send it to the printer.
  useEffect(() => {
    if (!directPrint) return;
    const code = directPrint?.category?.code;
    const isEmergency = code === "emergency";
    const label = isEmergency ? "Patient History Sheet" : code === "laboratory" ? "Laboratory Receipt" : "Out-Door Patient Ticket";
    const id = setTimeout(async () => {
      try {
        // The fixed paper (OPD: A5, laboratory: thermal) or else the Super Admin's per-desk format decides
        // the output; thermal keeps the raw-ESC/POS-first pipeline with the offscreen HTML fallback.
        await printTransactionSlip(directPrint, settings, {
          htmlEl: printRef.current,
          onNotPrinted: (reason) => showGlobalToast({ severity: "warn", summary: "Not printed", detail: reason, life: 8000 }),
        });
      } catch { showGlobalToast({ severity: "error", summary: "Print failed", detail: "Could not print the token." }); }
      setDirectPrint(null);
    }, 60);
    return () => clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [directPrint]);

  // hooks
  const {
    getAllTransactions,
    getTransactionsByStatus,
    getTransactionsReport,
    softDeleteTransaction,
    voidTransaction,
    isLoading,
  } = useTransaction();
  const { getAllRegisteredUsers } = useStaff();

  // Only Super Admin / Medical Supt. / Accountant may void a fee (matches the server rule).
  const { isAdmin, staffRole } = useAuth();
  const canVoid = isAdmin || staffRole === "admin" || staffRole === "accountant";
  const canCollectMoney = mayTakeMoney({ isAdmin, staffRole });
  // Laboratory balance: { transaction } while the collect window is open (transaction null = find by receipt number).
  const [collecting, setCollecting] = useState(null);

  // Void (correction) dialog state
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState("");
  // Refund dialog state — same roles as void; the server enforces both again.
  const [refundTarget, setRefundTarget] = useState(null);

  // staff options (for "Created By" filter)
  const [staffMembers, setStaffMembers] = useState([]);
  const staffOptions = useMemo(
    () =>
      (staffMembers || []).map((s) => ({
        label: s.name || s.username || s._id,
        value: s._id,
      })),
    [staffMembers]
  );

  // table controls
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("createdAt");
  const [sortOrder, setSortOrder] = useState(-1);
  const [filter, setFilter] = useState("");

  // filtering tabs
  const [statusFilter, setStatusFilter] = useState("all"); // "all" | "paid" | "delete" | "refund"
  const [handoverFilter, setHandoverFilter] = useState("all"); // "all" | "received" | "pending"
  // Ledger narrowing that the server resolves DB-side: which desk, which patient category, and when.
  const [deskFilter, setDeskFilter] = useState("all");        // "all" | general | emergency | specialist | laboratory
  const [typeFilter, setTypeFilter] = useState("all");        // "all" | a configured patient category
  const [range, setRange] = useState(null);                   // [Date] | [Date, Date] from the range picker

  // The categories the hospital actually bills under, plus anything historic still on old rows.
  const patientTypeOptions = useMemo(() => {
    const configured = normalizePatientTypes(settings?.patientTypes).map((t) => t.name);
    return [{ label: "All patient types", value: "all" }, ...configured.map((n) => ({ label: n, value: n }))];
  }, [settings?.patientTypes]);

  const ymd = (d) => (d instanceof Date && !isNaN(d) ? new Intl.DateTimeFormat("en-CA").format(d) : "");
  // The picker gives [from] then [from, to]; a half-finished range must not narrow anything yet.
  const [rangeStart, rangeEnd] = Array.isArray(range) ? range : [];
  const rangeReady = !!(rangeStart && rangeEnd);
  const narrowing = {
    category: deskFilter === "all" ? "" : deskFilter,
    patientType: typeFilter === "all" ? "" : typeFilter,
    startDate: rangeReady ? ymd(rangeStart) : "",
    endDate: rangeReady ? ymd(rangeEnd) : "",
  };
  const activeNarrowing = Object.values(narrowing).filter(Boolean).length;
  const clearNarrowing = () => { setDeskFilter("all"); setTypeFilter("all"); setRange(null); setFirst(0); };
  const filterPanel = useRef(null);

  // report state
  const [reportParams, setReportParams] = useState(null);   // { createdBy, startDate, endDate }
  const [reportTotals, setReportTotals] = useState(null);   // aggregates from backend
  const [reportWindow, setReportWindow] = useState(null);   // { createdBy, startISO, endISO }

  // The status tabs and report mode read different key ranges and cannot honour the desk / patient-type
  // / date narrowing — disable those controls rather than let one sit there looking applied while it
  // changes nothing. (Declared here: it reads reportParams, which is state defined just above.)
  const narrowingDisabled = !!reportParams || statusFilter !== "all";
  // What the Filters button's badge counts — everything narrowing the list, not just the new controls.
  const totalActiveFilters = (narrowingDisabled ? 0 : activeNarrowing)
    + (statusFilter !== "all" ? 1 : 0)
    + (handoverFilter !== "all" ? 1 : 0);

  // load staff once
  useEffect(() => {
    (async () => {
      try {
        const response = await getAllRegisteredUsers();
        setStaffMembers(Array.isArray(response) ? response : []);
      } catch {
        showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load staff" });
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // load data whenever controls change
  useEffect(() => {
    loadTransactions(first / rows, rows, sortField, sortOrder, filter);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, sortField, sortOrder, filter, statusFilter, reportParams, handoverFilter, deskFilter, typeFilter, rangeReady, narrowing.startDate, narrowing.endDate]);

  // Live refresh: reload the current page whenever any desk records/voids a fee.
  useLiveRefresh("transactions", () => loadTransactions(first / rows, rows, sortField, sortOrder, filter));

  const loadTransactions = async (page, rowsPerPage, sField, sOrder, filter = "") => {
    try {
      // Priority: Report → Status → All
      if (reportParams) {
        const response = await getTransactionsReport({
          ...reportParams,
          page,
          rows: rowsPerPage,
          sortField: sField,
          sortOrder: sOrder,
          filter,
        });
        setTransactions(response?.transactions || []);
        setTransactionsCount(response?.totalTransactions || 0);
        setCountIsCapped(false);
        setReportTotals(response?.reportTotals || null);
        setReportWindow(response?.window || null);
        return;
      }

      const handover = handoverFilter === "all" ? "" : handoverFilter;
      // Desk / patient-category / date narrowing rides the default (all-status) view, where the server
      // can resolve each one against an index. The status tabs read a different range and ignore them,
      // so the controls are disabled there rather than silently doing nothing.
      const response =
        statusFilter === "all"
          ? await getAllTransactions(page, rowsPerPage, sField, sOrder, filter, handover, narrowing)
          : await getTransactionsByStatus(statusFilter, page, rowsPerPage, sField, sOrder, filter);
      setTransactions(response?.transactions || []);
      setTotalTransactions(response?.totalTransactions || 0);
      setTransactionsCount(response?.totalTransactions || 0);
      setCountIsCapped(!!response?.totalIsCapped);
      setReportTotals(null);
      setReportWindow(null);
    } catch (error) {
      console.error("TransactionDataTable load error:", error);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load Transactions" });
    }
  };

  // table handlers
  const onPageChange = (e) => {
    const pageIndex = e.first / e.rows;
    setFirst(e.first);
    setRows(e.rows);
    loadTransactions(pageIndex, e.rows, sortField, sortOrder, filter);
  };

  const onSort = (e) => {
    setSortField(e.sortField);
    setSortOrder(e.sortOrder);
    loadTransactions(first / rows, rows, e.sortField, e.sortOrder, filter);
  };


  const onStatusChange = (e) => {
    setStatusFilter(e.value);
    setReportParams(null); // leaving report mode
    setReportTotals(null);
    setReportWindow(null);
    setFirst(0);
  };

  // report handlers
  const handleRunReport = ({ createdBy, startDate, endDate }) => {
    setReportParams({ createdBy, startDate, endDate });
    setStatusFilter("all"); // report ignores status tabs
    setFirst(0);
  };

  const handleClearReport = () => {
    setReportParams(null);
    setReportTotals(null);
    setReportWindow(null);
    setFirst(0);
  };

  // ui helpers
  const formatDate = (rowData) => {
    const d = new Date(rowData.createdAt);
    if (!rowData.createdAt || isNaN(d.getTime())) return "N/A";
    return new Intl.DateTimeFormat("en-US", { year: "numeric", month: "long", day: "numeric" }).format(d);
  };

  const statusBodyTemplate = (rowData) => {
    const status = (rowData?.status || "").toLowerCase();
    const severity = status === "paid" ? "success" : (status === "delete" || status === "void") ? "danger" : "warning";
    // A lab fee still owed is not "paid", whatever its record status says.
    const due = dueStateOf(rowData);
    if (due) {
      return (
        <div className="flex flex-col gap-0.5 items-start">
          <Tag severity={due === "unpaid" ? "danger" : "warning"} value={due === "unpaid" ? "UNPAID" : "PARTIAL"} />
          <span className="text-xs" style={{ color: "#b45309" }}>due {money(outstandingOf(rowData))}</span>
        </div>
      );
    }
    const tag = <Tag severity={severity} value={status.toUpperCase()} />;
    if (status === "void" && rowData?.voidReason) {
      return <span title={`Voided by ${rowData.voidedByName || "staff"}: ${rowData.voidReason}`}>{tag}</span>;
    }
    // A partially refunded fee stays "paid" — say how much has gone back so the row explains itself.
    const refunded = Number(rowData?.refundedTotal) || 0;
    if (refunded > 0) {
      return (
        <div className="flex flex-col gap-0.5">
          {tag}
          <span className="text-xs" style={{ color: "#b45309" }} title="Amount refunded to the patient">
            −{money(refunded)} refunded
          </span>
        </div>
      );
    }
    return tag;
  };

  const submitVoid = async () => {
    const reason = voidReason.trim();
    if (!reason) { showGlobalToast({ severity: "warn", summary: "Reason required", detail: "Enter why this fee is being voided." }); return; }
    try {
      await voidTransaction(voidTarget._id, reason);
      showGlobalToast({ severity: "success", summary: "Voided", detail: "Fee voided and removed from revenue." });
      setVoidTarget(null); setVoidReason("");
      const pageIndex = first / rows;
      await loadTransactions(pageIndex, rows, sortField, sortOrder, filter);
    } catch (err) {
      showGlobalToast({ severity: "error", summary: "Failed", detail: err?.response?.data?.message || "Could not void the fee." });
    }
  };

  /**
   * The patient category the visit was BILLED under — a snapshot on the transaction, not today's
   * record, so a receipt always explains the amount beside it. Also says who paid: a card owing the
   * money and a free visit both show Rs 0 taken, and only this tells them apart.
   */
  const patientTypeBodyTemplate = (rowData) => {
    const name = rowData?.patient_type || "";
    if (!name) return <span className="text-gray-400">—</span>;
    const programme = cardOwed(rowData);
    const card = rowData?.patient_card || rowData?.healthCard?.number || "";
    return (
      <div className="flex flex-col gap-0.5">
        <span className="font-medium">{name}</span>
        {card ? <span className="text-xs text-gray-400">{card}</span> : null}
        {programme > 0 ? <span className="text-xs" style={{ color: "#0369a1" }}>card pays</span> : null}
      </div>
    );
  };

  // Whether the receipt was printed & handed over to the patient (recorded on the "Done — Received" step).
  const handoverBodyTemplate = (rowData) =>
    rowData?.handedOver
      ? <Tag severity="success" icon="pi pi-check" value="Received" />
      : <Tag severity="warning" icon="pi pi-clock" value="Pending" />;

  const confirmSoftDelete = (rowData) => {
    confirmDialog({
      message: "Are you sure you want to mark this transaction as deleted?",
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptLabel: "Yes, delete",
      rejectLabel: "Cancel",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          await softDeleteTransaction(rowData._id);
          showGlobalToast({ severity: "success", summary: "Deleted", detail: "Transaction marked as deleted." });
          const pageIndex = first / rows;
          await loadTransactions(pageIndex, rows, sortField, sortOrder, filter);
        } catch (err) {
          console.error("Soft delete failed:", err);
          showGlobalToast({ severity: "error", summary: "Failed", detail: "Could not delete transaction." });
        }
      },
    });
  };

  const actionBodyTemplate = (rowData) => {
    const status = (rowData?.status || "").toLowerCase();
    const isDeleted = status === "delete";
    const isVoided = status === "void";
    return (
      <div className="flex items-center gap-2">
        {/* One-click token reprint — prints the Out-Door Ticket / Patient History Sheet straight away. */}
        {!isDeleted && (
          <Button
            icon="pi pi-print"
            severity="success"
            rounded
            loading={preparing === rowData._id || directPrint?._id === rowData._id}
            tooltip="Print token" tooltipOptions={{ position: "bottom" }}
            onClick={() => quickPrint(rowData)}
          />
        )}
        {/* Preview the token first, then print (when you want to check before printing). */}
        {!isDeleted && (
          <Button
            icon="pi pi-search"
            severity="success"
            outlined rounded
            tooltip="Preview token" tooltipOptions={{ position: "bottom" }}
            onClick={() => setReprint(rowData)}
          />
        )}
        <Button
          icon="pi pi-eye"
          severity="info"
          outlined rounded
          tooltip="View details" tooltipOptions={{ position: "bottom" }}
          onClick={() => setViewTransaction(rowData)}
        />
        {/* Collect an outstanding laboratory balance. */}
        {canCollectMoney && outstandingOf(rowData) > 0 && (
          <Button
            icon="pi pi-wallet"
            severity="warning"
            rounded
            tooltip="Collect balance" tooltipOptions={{ position: "bottom" }}
            onClick={() => setCollecting({ transaction: rowData })}
          />
        )}
        {/* Refund — permitted roles only, and only while collected money remains refundable. The
            server re-checks the role, the headroom, and duplicate submissions. */}
        {canVoid && !isVoided && !isDeleted &&
          receivedOf(rowData) - (Number(rowData?.refundedTotal) || 0) > 0 && (
            <Button
              icon="pi pi-replay"
              severity="help"
              outlined rounded
              tooltip="Refund" tooltipOptions={{ position: "bottom" }}
              onClick={() => setRefundTarget(rowData)}
            />
          )}
        {/* Void (correction) — permitted roles only, on a live (non-void, non-deleted) fee */}
        {canVoid && !isVoided && !isDeleted && (
          <Button
            icon="pi pi-ban"
            severity="warning"
            outlined rounded
            tooltip="Void / correct" tooltipOptions={{ position: "bottom" }}
            onClick={() => { setVoidTarget(rowData); setVoidReason(""); }}
          />
        )}
        {/* Delete is restricted to Super Admin / MS / Accountant (same rule as Void) — receptionists view only. */}
        {canVoid && !isDeleted && !isVoided && (
          <Button
            icon="pi pi-trash"
            severity="danger"
            outlined rounded
            tooltip="Delete (soft)" tooltipOptions={{ position: "bottom" }}
            onClick={() => confirmSoftDelete(rowData)}
          />
        )}
      </div>
    );
  };

  const rowClassName = (data) => {
    const s = (data?.status || "").toLowerCase();
    return (s === "delete" || s === "void") ? "opacity-70 bg-gray-50 italic" : "";
  };

  const refNoBody = (rowData) => {
    const s = (rowData?.status || "").toLowerCase();
    const struck = s === "delete" || s === "void";
    return <span className={struck ? "line-through decoration-1" : ""}>{rowData?.orderNumber}</span>;
  };

  // header
  const renderHeader = () => {
    const statusOptions = [
      { label: "All", value: "all" },
      { label: "Paid", value: "paid" },
      { label: "Voided", value: "void" },
      { label: "Delete", value: "delete" },
    ];

    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <span className="m-0 text-lg font-semibold flex items-center gap-2">
            Transactions({totalTransactions}{countIsCapped ? "+" : ""})
            {countIsCapped && (
              <span className="text-xs font-normal text-gray-500" title="Showing the most recent matches. Narrow the view with a date range or search to see an exact count.">
                <i className="pi pi-info-circle mr-1" />most recent {totalTransactions}
              </span>
            )}
          </span>

          {/* The default toolbar is search + ONE filter button. Everything else lives in the panel,
              because a row of always-on dropdowns is noise on the view people use most. */}
          <div className="flex items-center gap-2">
            <DebouncedSearch onSearch={(v) => { setFirst(0); setFilter(v); }} placeholder="Search ref, patient, phone…" />

            {canCollectMoney && (
              <Button icon="pi pi-wallet" label="Collect balance" severity="warning" outlined
                tooltip="Receive an unpaid lab fee by its receipt number" tooltipOptions={{ position: "bottom" }}
                onClick={() => setCollecting({ transaction: null })} />
            )}

            <Button
              icon="pi pi-sliders-h"
              label={totalActiveFilters ? `Filters · ${totalActiveFilters}` : "Filters"}
              severity={totalActiveFilters ? undefined : "secondary"}
              outlined={!totalActiveFilters}
              onClick={(e) => filterPanel.current?.toggle(e)}
            />
          </div>
        </div>

        {/* Applied filters read back as removable chips, so what is narrowing the ledger is always
            visible without opening anything. Nothing shows here in the default view. */}
        {activeNarrowing > 0 && !narrowingDisabled && (
          <div className="flex flex-wrap items-center gap-1.5">
            {narrowing.category && (
              <Chip label={`Desk: ${DESK_LABEL[narrowing.category] || narrowing.category}`} removable
                onRemove={() => { setFirst(0); setDeskFilter("all"); }} />
            )}
            {narrowing.patientType && (
              <Chip label={`Type: ${narrowing.patientType}`} removable
                onRemove={() => { setFirst(0); setTypeFilter("all"); }} />
            )}
            {narrowing.startDate && (
              <Chip label={`${narrowing.startDate} → ${narrowing.endDate}`} removable
                onRemove={() => { setFirst(0); setRange(null); }} />
            )}
            <Button label="Clear all" icon="pi pi-times" size="small" text onClick={clearNarrowing} />
          </div>
        )}

        {/* ===== The filter panel — opened from one button, so the default view stays clean ===== */}
        <OverlayPanel ref={filterPanel} showCloseIcon dismissable style={{ width: "31rem", maxWidth: "94vw" }}>
          <div className="space-y-3">
            {/* The windows people actually ask for, one click each. */}
            <div>
              <div className="text-xs font-semibold text-gray-500 mb-1.5">Quick range</div>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_RANGES.map((q) => {
                  const [qs, qe] = q.build();
                  const on = rangeReady && ymd(rangeStart) === ymd(qs) && ymd(rangeEnd) === ymd(qe);
                  return (
                    <Button key={q.label} label={q.label} size="small" outlined={!on}
                      onClick={() => { setFirst(0); setRange([qs, qe]); }} />
                  );
                })}
                {rangeReady && <Button label="Any date" icon="pi pi-times" size="small" text onClick={() => { setFirst(0); setRange(null); }} />}
              </div>
            </div>

            <div>
              <label className="block text-xs font-semibold text-gray-500 mb-1">Or an exact range</label>
              <Calendar
                value={range}
                onChange={(e) => { setFirst(0); setRange(e.value); }}
                selectionMode="range" readOnlyInput showIcon showButtonBar
                dateFormat="dd/mm/yy" maxDate={new Date()}
                placeholder="Pick a start and end date" className="w-full"
              />
              {/* A half-picked range would otherwise sit there looking applied while changing nothing. */}
              {rangeStart && !rangeEnd && (
                <small style={{ color: "#b45309" }}><i className="pi pi-info-circle mr-1" />pick the end date to apply it</small>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Desk / type</label>
                <Dropdown value={deskFilter} className="w-full"
                  options={[{ label: "All desks", value: "all" }, ...Object.entries(DESK_LABEL).map(([value, label]) => ({ label, value }))]}
                  onChange={(e) => { setFirst(0); setDeskFilter(e.value); }} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Patient type</label>
                <Dropdown value={typeFilter} options={patientTypeOptions} className="w-full"
                  onChange={(e) => { setFirst(0); setTypeFilter(e.value); }} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Status</label>
                <Dropdown value={statusFilter} options={statusOptions} onChange={onStatusChange}
                  className="w-full" disabled={!!reportParams} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-gray-500 mb-1">Handover</label>
                <Dropdown
                  value={handoverFilter}
                  options={[
                    { label: "All handovers", value: "all" },
                    { label: "Received", value: "received" },
                    { label: "Pending", value: "pending" },
                  ]}
                  onChange={(e) => { setFirst(0); setHandoverFilter(e.value); }}
                  className="w-full" disabled={!!reportParams || statusFilter !== "all"} />
              </div>
            </div>

            {/* Desk / patient-type / date read a different key range than the status tabs, so they
                cannot be combined — say so instead of leaving a dead control. */}
            {narrowingDisabled && (
              <Message className="w-full justify-start" severity="warn"
                text={reportParams
                  ? "Desk, patient type and date apply to the ledger — clear the report to use them."
                  : "Desk, patient type and date apply to the All-status view."} />
            )}

            <div className="flex justify-between items-center pt-1">
              <span className="text-xs text-gray-400">
                {totalActiveFilters ? `${totalActiveFilters} filter${totalActiveFilters === 1 ? "" : "s"} applied` : "No filters applied"}
              </span>
              <Button label="Reset all" icon="pi pi-refresh" size="small" text
                onClick={() => { clearNarrowing(); setHandoverFilter("all"); setStatusFilter("all"); }} />
            </div>
          </div>
        </OverlayPanel>

        {/* Report controls + KPIs (uses new backend fields incl. refunds & expenses) */}
        <TransactionsReportBar
          users={staffOptions}                 // ✅ pass staff options
          onRun={handleRunReport}
          onClear={handleClearReport}
          isRunning={isLoading}
          reportTotals={reportTotals}          // ✅ includes totalRefunds*, totalExpenses, netSales, netProfit
          reportWindow={reportWindow}          // ✅ shows who & time period
        />
      </div>
    );
  };

  const header = renderHeader();

  return (
    <>
      <div className="card">
        <ConfirmDialog />
        <DataTable
          header={header}
          value={transactions}
          lazy
          showGridlines
          paginator
          first={first}
          rows={rows}
          onPage={onPageChange}
          rowsPerPageOptions={[10, 25, 50]}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
          totalRecords={transactionsCount}
          loading={isLoading}
          rowClassName={rowClassName}
        >
          <Column body={(rowData, options) => options?.rowIndex + 1} header="S. No" />
          <Column field="orderNumber" header="REF No" body={refNoBody} />
          <Column
            header="Collected By"
            body={(r) => (
              <div className="flex flex-col gap-0.5">
                <span className="font-medium">{r?.createdByUser?.name || "---"}</span>
                <span className="text-xs text-gray-400">Receptionist</span>
              </div>
            )}
          />
          <Column
            header="Desk / Type"
            body={(r) => (
              <div className="flex flex-col gap-0.5">
                <Tag value={DESK_LABEL[r.category?.code] || r.category?.name || "—"} severity={DESK_TONE[r.category?.code] || "info"} />
                {r.category?.code === "specialist" && (r.category?.name || r.doctor?.name) ? (
                  <span className="text-xs text-gray-500">{r.category?.name}{r.doctor?.name ? ` · Dr. ${r.doctor.name}` : ""}</span>
                ) : null}
                {r.referredBy ? (
                  <span className="text-xs text-gray-500" title={referredByTitle(r.referredBy)}>Referred by {referredByText(r.referredBy)}</span>
                ) : null}
                {r.category?.code === "emergency" && r.emergencyLevel ? (
                  <span className="text-xs text-gray-500">Level {r.emergencyLevel}</span>
                ) : null}
              </div>
            )}
          />
          <Column header="Patient ID" body={(r) => r?.patient_ref || "N/A"} />
          <Column header="Patient Name" body={(r) => r?.patient_name || "Walk In"} />
          <Column header="Patient Type" body={patientTypeBodyTemplate} />
          <Column header="Phone No" body={(r) => r?.patient_phone || "N/A"} />
          <Column field="status" header="Status" body={statusBodyTemplate} sortable />
          <Column header="Handover" body={handoverBodyTemplate} />
          <Column header="Total" style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }}
            body={(r) => <span className="font-semibold">{money(r.grandTotal || 0)}</span>} />
          {/* The two halves of that total, kept apart: what was taken at the desk, and what a card
              scheme owes. A card visit showed Total 20 / Paid 0 with the missing 20 explained nowhere. */}
          <Column header="Cash taken" style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }}
            body={(r) => {
              const got = (Number(r.paidAmount) || 0) + (Number(r.collectedLater) || 0);
              return got > 0 ? money(got) : <span className="text-gray-300">—</span>;
            }} />
          <Column header="Card pays" style={{ textAlign: "right" }} headerStyle={{ textAlign: "right" }}
            body={(r) => {
              const owed = cardOwed(r);
              return owed > 0
                ? <span className="font-semibold" style={{ color: "#0369a1" }}>{money(owed)}</span>
                : <span className="text-gray-300">—</span>;
            }} />
          <Column field="createdAt" header="Date" body={formatDate} sortable />
          <Column header="Actions" body={actionBodyTemplate} />
        </DataTable>
      </div>

      <ViewTransactionsDialog
        visible={!!viewTransaction}
        transaction={viewTransaction}
        onHide={() => setViewTransaction(null)}
        onSuccess={() => {
          const pageIndex = first / rows;
          loadTransactions(pageIndex, rows, sortField, sortOrder, filter);
        }}
      />

      <CollectBalanceDialog visible={!!collecting} transaction={collecting?.transaction || null}
        onClose={(collectedNow) => {
          setCollecting(null);
          if (collectedNow) loadTransactions(first / rows, rows, sortField, sortOrder, filter);
        }} />

      {/* Refund — partial/full against the collected amount, with printed signature receipt. The
          table refreshes itself through the live-refresh stream when the refund is recorded. */}
      <RefundDialog transaction={refundTarget} onHide={() => {
        setRefundTarget(null);
        const pageIndex = first / rows;
        loadTransactions(pageIndex, rows, sortField, sortOrder, filter);
      }} />

      {/* Preview the token/slip before printing — view + Print only (no receive step). */}
      <ReceiptModal
        visible={!!reprint}
        transaction={reprint}
        title={`Token · ${reprint?.patient_ref || reprint?.orderNumber || ""}`}
        onClose={() => setReprint(null)}
      />

      {/* Off-screen slip used by the one-click "Print token" action. */}
      <div style={{ position: "absolute", left: "-99999px", top: 0 }} aria-hidden="true">
        <div ref={printRef}>
          {directPrint && (
            directPrint.category?.code === "emergency"
              ? <PatientHistorySheet transaction={directPrint} />
              : directPrint.category?.code === "laboratory"
                ? <LabTicket transaction={directPrint} />
                : <OutDoorTicket transaction={directPrint} />
          )}
        </div>
      </div>

      {/* Void / correction — record-only, requires a reason */}
      <Dialog
        header="Void this fee (correction)"
        visible={!!voidTarget}
        style={{ width: "32rem" }}
        modal draggable={false}
        onHide={() => { setVoidTarget(null); setVoidReason(""); }}
        footer={
          <div className="flex justify-end gap-2">
            <Button label="Cancel" text onClick={() => { setVoidTarget(null); setVoidReason(""); }} />
            <Button label="Void fee" icon="pi pi-ban" severity="danger" loading={isLoading} onClick={submitVoid} />
          </div>
        }
      >
        <p className="text-sm text-gray-600 mb-3">
          Voiding keeps the record for audit but removes it from revenue. Ref <strong>{voidTarget?.orderNumber}</strong>
          {" · "}{voidTarget?.patient_name || "Walk-in"}. To correct a wrong entry, void it here then collect the correct fee again.
        </p>
        <label className="block text-sm font-medium mb-1">Reason <span className="text-red-500">*</span></label>
        <InputTextarea value={voidReason} onChange={(e) => setVoidReason(e.target.value)} rows={3} autoResize className="w-full"
          placeholder="e.g. wrong category selected, duplicate entry, wrong patient…" />
      </Dialog>
    </>
  );
};
