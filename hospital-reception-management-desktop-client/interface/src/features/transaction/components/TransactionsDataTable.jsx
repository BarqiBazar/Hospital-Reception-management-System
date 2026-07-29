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
import { Tag } from "primereact/tag";

import { useAuth } from "@/hooks/useAuth";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useTransaction } from "../hooks/useTransaction";
import { ViewTransactionsDialog } from "./ViewTransactionDialog";
import { ReceiptModal } from "@/features/feecollection/components/ReceiptModal";
import { OutDoorTicket } from "@/features/feecollection/components/OutDoorTicket";
import { PatientHistorySheet } from "@/features/feecollection/components/PatientHistorySheet";
import { LabTicket } from "@/features/feecollection/components/LabTicket";
import { printElement, printEscpos, escposLayout } from "@/utils/printReceipt";
import { escposForTransaction } from "@/features/feecollection/escposSlips";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useDebounce } from "@/hooks/useDebounce";
import { useStaff } from "../../staff/hooks/useStaff";
import { TransactionsReportBar } from "./TransactionsReportBar";

const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist OPD", laboratory: "Laboratory" };
const DESK_TONE = { general: "info", emergency: "danger", specialist: "warning", laboratory: "success" };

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

  // One-click token reprint: render the slip off-screen, then send it to the printer.
  useEffect(() => {
    if (!directPrint) return;
    const code = directPrint?.category?.code;
    const isEmergency = code === "emergency";
    const label = isEmergency ? "Patient History Sheet" : code === "laboratory" ? "Laboratory Receipt" : "Out-Door Patient Ticket";
    const id = setTimeout(async () => {
      try {
        // Raw ESC/POS first (see ReceiptModal for why); the offscreen HTML slip is the fallback.
        if (!(await printEscpos(escposForTransaction(directPrint, settings, await escposLayout())))) {
          printElement(printRef.current, label);
        }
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

  // Void (correction) dialog state
  const [voidTarget, setVoidTarget] = useState(null);
  const [voidReason, setVoidReason] = useState("");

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

  // report state
  const [reportParams, setReportParams] = useState(null);   // { createdBy, startDate, endDate }
  const [reportTotals, setReportTotals] = useState(null);   // aggregates from backend
  const [reportWindow, setReportWindow] = useState(null);   // { createdBy, startISO, endISO }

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
  }, [rows, sortField, sortOrder, filter, statusFilter, reportParams, handoverFilter]);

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
      const response =
        statusFilter === "all"
          ? await getAllTransactions(page, rowsPerPage, sField, sOrder, filter, handover)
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
    const tag = <Tag severity={severity} value={status.toUpperCase()} />;
    if (status === "void" && rowData?.voidReason) {
      return <span title={`Voided by ${rowData.voidedByName || "staff"}: ${rowData.voidReason}`}>{tag}</span>;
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
            loading={directPrint?._id === rowData._id}
            tooltip="Print token" tooltipOptions={{ position: "bottom" }}
            onClick={() => setDirectPrint(rowData)}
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

          <div className="flex items-center gap-3">
            {/* Status dropdown (disabled in report mode) */}
            <Dropdown
              value={statusFilter}
              options={statusOptions}
              onChange={onStatusChange}
              className="w-40"
              placeholder="Status"
              disabled={!!reportParams}
            />

            {/* Handover (received / pending) filter — applies in the default (all-status) view */}
            <Dropdown
              value={handoverFilter}
              options={[
                { label: "All handovers", value: "all" },
                { label: "Received", value: "received" },
                { label: "Pending", value: "pending" },
              ]}
              onChange={(e) => { setFirst(0); setHandoverFilter(e.value); }}
              className="w-40"
              placeholder="Handover"
              disabled={!!reportParams || statusFilter !== "all"}
            />

            <DebouncedSearch onSearch={(v) => { setFirst(0); setFilter(v); }} placeholder="Search ref, patient, phone…" />
          </div>
        </div>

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
                {r.category?.code === "emergency" && r.emergencyLevel ? (
                  <span className="text-xs text-gray-500">Level {r.emergencyLevel}</span>
                ) : null}
              </div>
            )}
          />
          <Column header="Patient ID" body={(r) => r?.patient_ref || "N/A"} />
          <Column header="Patient Name" body={(r) => r?.patient_name || "Walk In"} />
          <Column header="Phone No" body={(r) => r?.patient_phone || "N/A"} />
          <Column field="status" header="Status" body={statusBodyTemplate} sortable />
          <Column header="Handover" body={handoverBodyTemplate} />
          <Column
            header="Total"
            body={(r) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(r.grandTotal || 0)}
          />
          <Column
            header="Paid Amount"
            body={(r) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(r.paidAmount || 0)}
          />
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
