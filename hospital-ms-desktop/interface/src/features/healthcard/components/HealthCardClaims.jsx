import { useState, useEffect, useContext, useMemo, useCallback, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Calendar } from "primereact/calendar";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { InputSwitch } from "primereact/inputswitch";
import { IconField } from "primereact/iconfield";
import { InputIcon } from "primereact/inputicon";
import { TabView, TabPanel } from "primereact/tabview";
import { SelectButton } from "primereact/selectbutton";
import { Message } from "primereact/message";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";

import { claimApi } from "../api/claimApi";
import { patientApi } from "@/features/patients/api/patientApi";
import { useNavigate } from "react-router-dom";
import { useAuth } from "@/hooks/useAuth";
import { hasPermission } from "@/utils/permissions";
import { normalizePatientTypes, ruleFor, isCardPays, SERVICE_KEYS } from "@/features/settings/utils/patientBilling";
import { useSettings } from "@/hooks/useSettings";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useFillViewport } from "@/hooks/useFillViewport";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printElement } from "@/utils/printReceipt";
import { RefundSlip } from "./RefundSlip";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const fmtWhen = (s) => { if (!s) return "—"; try { return new Date(s).toLocaleString(); } catch { return s; } };
const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/**
 * How each state reads to an accountant. The wording is deliberately about MONEY, not about workflow:
 * "Awaiting payment" tells them what to chase; "submitted" would not.
 */
const STATUS = {
  pending: { label: "To submit", severity: "warning", hint: "Raised at the desk — not yet sent to the scheme." },
  submitted: { label: "Awaiting payment", severity: "info", hint: "Sent to the scheme, waiting for the money." },
  received: { label: "Received", severity: "success", hint: "Paid by the scheme." },
  settled: { label: "Settled", severity: "success", hint: "Paid and banked — nothing further to do." },
  refund_due: { label: "Refund due", severity: "danger", hint: "The patient paid for this — they are owed it back." },
  refunded: { label: "Refunded", severity: "success", hint: "The patient has been paid back." },
  rejected: { label: "Rejected", severity: "danger", hint: "The scheme refused it — fix and resubmit." },
  written_off: { label: "Written off", severity: null, hint: "No longer being chased." },
  voided: { label: "Voided", severity: null, hint: "The visit behind it was cancelled." },
};
const statusTag = (s) => {
  const meta = STATUS[s] || { label: s, severity: null };
  return <Tag value={meta.label} severity={meta.severity || undefined} rounded />;
};

const FILTERS = [
  { label: "To submit", value: "pending" },
  { label: "Awaiting", value: "submitted" },
  { label: "Refunds due", value: "refund_due" },
  { label: "Closed", value: "settled" },
  { label: "All", value: "all" },
];

/** "1 claim", "3 claims", "nothing" — a screen about money should not say "1 claim(s)". */
const countLabel = (n, one = "claim", many = "claims") => (n ? `${n} ${n === 1 ? one : many}` : `no ${many}`);

/**
 * A summary tile, and the primary way of moving around this screen.
 *
 * A tile holding nothing is drawn quiet: an accountant should be able to see, without reading, which
 * piles actually need work today. The one in view is outlined so the list below is never a mystery.
 */
const Tile = ({ icon, tint, ink, label, value, sub, onClick, active, empty }) => (
  <button
    type="button"
    onClick={onClick}
    className="card p-3 text-left w-full transition-all"
    style={{
      border: `2px solid ${active ? ink : "transparent"}`,
      opacity: empty && !active ? 0.62 : 1,
      cursor: onClick ? "pointer" : "default",
    }}
  >
    <div className="flex items-center gap-2 mb-1">
      <span className="flex items-center justify-center h-7 w-7 rounded-lg shrink-0"
        style={{ background: empty ? "#f1f5f9" : tint, color: empty ? "#94a3b8" : ink }}>
        <i className={icon} style={{ fontSize: "0.85rem" }} />
      </span>
      <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500 truncate">{label}</div>
      {active ? <i className="pi pi-angle-down ml-auto shrink-0" style={{ color: ink, fontSize: "0.7rem" }} /> : null}
    </div>
    <div className="text-xl font-extrabold" style={{ color: empty ? "#94a3b8" : ink }}>{value}</div>
    {/* Reserved even when empty, so every tile in the row is the same height. */}
    <div className="text-[11px] text-gray-500 mt-0.5">{sub || " "}</div>
  </button>
);

/**
 * HEALTH CARD CLAIMS — the accountant's screen for money that is not in the drawer.
 *
 * Two quite different piles of money live here and the screen never lets them blur:
 *   • claims the SCHEME funds — the patient walked out paying nothing, so what arrives is income;
 *   • claims the PATIENT funded — their card was not active, they paid to be treated, and what
 *     arrives is theirs. Those land in "Refunds due" and leave the drawer again.
 */
export const HealthCardClaims = () => {
  // `useAuth` exposes the permission MAP, not a checker — the shared helper takes it as its first
  // argument. The Super Admin bypasses the matrix entirely, as everywhere else in the app.
  const { userPermissions, userRole, isAdmin } = useAuth();
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const navigate = useNavigate();
  const canAct = isAdmin || userRole === "admin" || hasPermission(userPermissions, "healthcard", "create");

  const [tab, setTab] = useState(0);
  const [status, setStatus] = useState("pending");
  const [search, setSearch] = useState("");
  const [range, setRange] = useState(null);          // [from, to] or null
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState(null);
  const [loading, setLoading] = useState(true);
  const [selected, setSelected] = useState([]);
  const [busy, setBusy] = useState(false);
  const [pageSize, setPageSize] = useState(25);

  // Dialog state
  const [submitDlg, setSubmitDlg] = useState(null);   // { ids }
  const [batchRef, setBatchRef] = useState("");
  const [receiveDlg, setReceiveDlg] = useState(null); // { ids, claims }
  const [paymentRef, setPaymentRef] = useState("");
  const [amounts, setAmounts] = useState({});
  const [refundDlg, setRefundDlg] = useState(null);   // one claim
  const [refundReceipt, setRefundReceipt] = useState("");
  const [slipRef, setSlipRef] = useState("");
  const [refundInFull, setRefundInFull] = useState(false);
  const [printing, setPrinting] = useState(null);     // the claim whose slip is rendered for printing

  // ---- Cards tab: the card registry, which IS the patient record (one card, one patient) ----
  const [cardSearch, setCardSearch] = useState("");
  const [cards, setCards] = useState([]);
  const [cardsLoading, setCardsLoading] = useState(false);
  const [savingCard, setSavingCard] = useState("");

  const screenRef = useRef(null);
  const slipRef_ = useRef(null);
  const screenHeight = useFillViewport(screenRef, { gap: 40 });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, sum] = await Promise.all([
        claimApi.list({
          status,
          search: search.trim(),
          from: range?.[0] ? toISODate(range[0]) : "",
          to: range?.[1] ? toISODate(range[1]) : "",
          limit: 200,
        }),
        claimApi.summary(),
      ]);
      setRows(list?.claims || []);
      setSummary(sum || null);
      setSelected([]);
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not load claims", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status, search, range]);

  useEffect(() => { load(); }, [load]);
  // A claim raised at a reception desk should appear here without a reload.
  useLiveRefresh(["claims", "transactions"], load);

  /**
   * The card registry is not a separate list — a card number is unique to a patient (registration
   * claims it atomically), so the patient record IS the registry. This just surfaces the card fields
   * of card-carrying patients so the accountant can correct a status the desk got wrong.
   */
  const loadCards = useCallback(async () => {
    setCardsLoading(true);
    try {
      const r = await patientApi.getAll(0, 100, "patient_id", -1, cardSearch.trim());
      setCards((r?.patients || []).filter((p) => `${p.cardNumber || ""}`.trim()));
    } catch (e) {
      setCards([]);
    } finally {
      setCardsLoading(false);
    }
  }, [cardSearch]);

  useEffect(() => { if (tab === 2) loadCards(); }, [tab, loadCards]);

  /** Correct a card's status. It changes what the DESK collects next visit, so it is never silent. */
  const setCardStatus = async (patient, status) => {
    setSavingCard(patient._id);
    try {
      await patientApi.update(patient._id, { ...patient, patientName: patient.name, patientPhone: patient.phone, cardStatus: status });
      showGlobalToast({
        severity: "success",
        summary: "Card updated",
        detail: `${patient.name}'s card is now ${status === "active" ? "active — the scheme will be billed" : "inactive — they will pay and be refunded later"}.`,
        life: 3500,
      });
      loadCards();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not update", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setSavingCard(""); }
  };

  const totals = useMemo(() => ({
    count: rows.length,
    amount: rows.reduce((s, c) => s + (Number(c.amount) || 0), 0),
    selectedAmount: selected.reduce((s, c) => s + (Number(c.amount) || 0), 0),
  }), [rows, selected]);

  const after = (result) => {
    const refused = result?.refused?.length || 0;
    showGlobalToast({
      severity: refused ? "warn" : "success",
      summary: refused ? "Partly applied" : "Done",
      detail: `${result?.message || "Updated."}${refused ? ` ${refused} could not be changed.` : ""}`,
      life: refused ? 5000 : 2500,
    });
    load();
  };
  const failed = (e) => showGlobalToast({
    severity: "error", summary: "Could not update", detail: e?.response?.data?.message || "Please try again.", life: 3500,
  });

  // ---- Actions -------------------------------------------------------------------------------
  const doSubmit = async () => {
    if (!batchRef.trim()) return;
    setBusy(true);
    try { after(await claimApi.submit(submitDlg.ids, batchRef.trim())); setSubmitDlg(null); setBatchRef(""); }
    catch (e) { failed(e); } finally { setBusy(false); }
  };

  const doReceive = async () => {
    setBusy(true);
    try {
      after(await claimApi.receive(receiveDlg.ids, { paymentRef: paymentRef.trim(), amounts }));
      setReceiveDlg(null); setPaymentRef(""); setAmounts({});
    } catch (e) { failed(e); } finally { setBusy(false); }
  };

  /**
   * The scheme paid in full — the ordinary case, one click plus a confirmation.
   *
   * Confirmed because it cannot be undone: "received" is a statement that public money arrived, and
   * the lifecycle deliberately refuses to walk it back. The confirmation states the count, the total,
   * and — the part that matters — how many of them become refunds owed to patients.
   */
  const receiveInFull = (claims) => {
    const list = (claims || []).filter(Boolean);
    if (!list.length) return;
    const total = list.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);
    const owed = list.filter((c) => c.fundedBy === "patient");
    const owedTotal = owed.reduce((sum, c) => sum + (Number(c.amount) || 0), 0);

    confirmDialog({
      header: "Record the scheme's payment",
      icon: "pi pi-check-circle",
      acceptLabel: `Yes, ${pkr(total)} received`,
      rejectLabel: "Cancel",
      acceptClassName: "p-button-success",
      message: (
        <div className="text-sm space-y-2" style={{ minWidth: 340 }}>
          <div>
            Marking <b>{countLabel(list.length)}</b> as paid <b>in full</b> — {pkr(total)} in total.
          </div>
          {owed.length > 0 && (
            <div className="rounded-lg p-2.5" style={{ background: "#fef2f2", border: "1px solid #fecaca" }}>
              <b>{countLabel(owed.length, "claim", "claims")}</b> ({pkr(owedTotal)}) were paid by the patient
              against an inactive card — they move to <b>Refunds due</b> and that money leaves the drawer.
            </div>
          )}
          <div className="text-xs text-gray-500">
            This cannot be undone. If the scheme paid less, cancel and use <b>Short payment</b> instead.
          </div>
        </div>
      ),
      accept: async () => {
        setBusy(true);
        try { after(await claimApi.receive(list.map((c) => c._id), {})); }
        catch (e) { failed(e); } finally { setBusy(false); }
      },
    });
  };

  const doRefund = async () => {
    setBusy(true);
    try {
      const r = await claimApi.refund(refundDlg._id, {
        receiptNumber: refundReceipt.trim(), slipRef: slipRef.trim(), refundInFull,
      });
      showGlobalToast({ severity: "success", summary: "Refunded", detail: r?.message || "Refund recorded.", life: 3000 });
      // Print the slip the patient signs for — the paper trail is the point of a cash refund.
      setPrinting(r?.claim || refundDlg);
      setTimeout(() => { printElement(slipRef_.current, "Refund Slip"); setPrinting(null); }, 60);
      setRefundDlg(null); setSlipRef(""); setRefundInFull(false); setRefundReceipt("");
      load();
    } catch (e) { failed(e); } finally { setBusy(false); }
  };

  const askWriteOff = (ids) => {
    let reason = "";
    confirmDialog({
      header: "Write off",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      acceptLabel: "Write off",
      message: (
        <div className="space-y-2" style={{ minWidth: 340 }}>
          <div className="text-sm">This is public money — say why the hospital is no longer chasing it. The reason is kept on the claim.</div>
          <InputText className="w-full" placeholder="e.g. Scheme closed the 2025 window" onChange={(e) => { reason = e.target.value; }} />
        </div>
      ),
      accept: async () => {
        if (!reason.trim()) {
          showGlobalToast({ severity: "warn", summary: "Reason required", detail: "A write-off needs a reason.", life: 3000 });
          return;
        }
        try { after(await claimApi.writeOff(ids, reason.trim())); } catch (e) { failed(e); }
      },
    });
  };

  const askReject = (ids) => {
    let reason = "";
    confirmDialog({
      header: "Rejected by the scheme",
      icon: "pi pi-times-circle",
      acceptLabel: "Mark rejected",
      message: (
        <div className="space-y-2" style={{ minWidth: 340 }}>
          <div className="text-sm">Record why the scheme refused it. A rejected claim can be corrected and resubmitted.</div>
          <InputText className="w-full" placeholder="e.g. Card number mismatch" onChange={(e) => { reason = e.target.value; }} />
        </div>
      ),
      accept: async () => { try { after(await claimApi.reject(ids, reason.trim())); } catch (e) { failed(e); } },
    });
  };

  // ---- Table ---------------------------------------------------------------------------------
  const fundedBody = (c) => (
    c.fundedBy === "patient"
      ? <span className="text-xs font-semibold flex items-center gap-1" style={{ color: "#b45309" }}>
        <i className="pi pi-user" /> Patient paid
      </span>
      : <span className="text-xs font-semibold flex items-center gap-1" style={{ color: "#0369a1" }}>
        <i className="pi pi-id-card" /> Scheme billed
      </span>
  );

  const patientBody = (c) => (
    <div className="min-w-0">
      <div className="font-medium truncate">{c.patient?.name || "—"}</div>
      <div className="text-[11px] text-gray-500 truncate">
        {[c.patient?.patient_id, c.card?.number].filter(Boolean).join(" · ") || "—"}
      </div>
    </div>
  );

  const visitBody = (c) => (
    <div className="min-w-0">
      <div className="text-sm truncate">{c.serviceName || c.service || "—"}</div>
      <div className="text-[11px] text-gray-500 truncate">{fmtDate(c.visitDate)} · {c.receiptNumber || "—"}</div>
    </div>
  );

  const amountBody = (c) => {
    const received = Number(c.receipt?.amount);
    const short = Number.isFinite(received) && received > 0 && received < Number(c.amount);
    return (
      <div className="text-right">
        <div className="font-bold">{pkr(c.amount)}</div>
        {c.receipt && (
          <div className="text-[11px]" style={{ color: short ? "#b45309" : "#15803d" }}>
            {short ? `received ${pkr(received)}` : "received in full"}
          </div>
        )}
      </div>
    );
  };

  const rowActions = (c) => (
    <div className="flex items-center gap-1 justify-end">
      {canAct && c.status === "refund_due" && (
        <Button label="Refund" icon="pi pi-replay" size="small" severity="danger"
          onClick={() => { setRefundDlg(c); setSlipRef(""); setRefundInFull(false); }} />
      )}
      {canAct && (c.status === "pending" || c.status === "rejected") && (
        <Button label="Submit" icon="pi pi-send" size="small" outlined
          onClick={() => { setSubmitDlg({ ids: [c._id] }); setBatchRef(""); }} />
      )}
      {canAct && (c.status === "pending" || c.status === "submitted") && (
        <>
          <Button label="Received" icon="pi pi-check" size="small" outlined severity="success"
            tooltip="The scheme paid this in full" tooltipOptions={{ position: "top" }}
            loading={busy} onClick={() => receiveInFull([c])} />
          <Button icon="pi pi-pencil" size="small" text severity="success"
            tooltip="Paid less than claimed" tooltipOptions={{ position: "top" }}
            onClick={() => { setReceiveDlg({ ids: [c._id], claims: [c] }); setPaymentRef(""); setAmounts({}); }} />
        </>
      )}
    </div>
  );

  const selectable = ["pending", "submitted", "rejected"].includes(status);

  const bulkBar = selected.length > 0 && canAct && (
    <div className="flex items-center gap-2 flex-wrap px-3 py-2 rounded-xl mb-2" style={{ background: "#eff6ff", border: "1px solid #bfdbfe" }}>
      <span className="text-sm font-semibold" style={{ color: "#1d4ed8" }}>
        {countLabel(selected.length)} selected · {pkr(totals.selectedAmount)}
      </span>
      {/* Selecting is easy; noticing you still have forty rows selected is not. Both ways out are here. */}
      <Button label={selected.length === rows.length ? "Clear" : `Select all ${countLabel(rows.length)}`}
        icon={selected.length === rows.length ? "pi pi-times" : "pi pi-check-square"} size="small" text
        onClick={() => setSelected(selected.length === rows.length ? [] : rows)} />
      <span className="flex-1" />
      <Button label="Mark submitted" icon="pi pi-send" size="small"
        onClick={() => { setSubmitDlg({ ids: selected.map((c) => c._id) }); setBatchRef(""); }} />
      <Button label="Mark received" icon="pi pi-check" size="small" severity="success"
        loading={busy} onClick={() => receiveInFull(selected)} />
      <Button label="Short payment…" icon="pi pi-pencil" size="small" text severity="success"
        onClick={() => { setReceiveDlg({ ids: selected.map((c) => c._id), claims: selected }); setPaymentRef(""); setAmounts({}); }} />
      <Button label="Rejected" icon="pi pi-times" size="small" outlined severity="danger"
        onClick={() => askReject(selected.map((c) => c._id))} />
      <Button label="Write off" icon="pi pi-ban" size="small" text severity="danger"
        onClick={() => askWriteOff(selected.map((c) => c._id))} />
    </div>
  );

  /**
   * An empty claim list has two very different meanings, and saying "No claims here" for both is how a
   * misconfiguration hides for a month: either nothing is outstanding (good), or NO CATEGORY IS BILLED
   * TO A SCHEME AT ALL, in which case no claim will ever appear no matter how many card patients are
   * registered. The second one is a setup problem and says so, with the way to fix it.
   */
  const schemeCategories = useMemo(
    () => normalizePatientTypes(settings?.patientTypes)
      .filter((p) => SERVICE_KEYS.some((k) => isCardPays(ruleFor(p, k).method))),
    [settings?.patientTypes]);
  const nothingBilled = schemeCategories.length === 0;

  const emptyClaims = nothingBilled ? (
    <div className="p-6 text-center">
      <i className="pi pi-exclamation-triangle text-2xl" style={{ color: "#b45309" }} />
      <div className="font-semibold mt-2">No category is billed to a card scheme</div>
      <div className="text-sm text-gray-500 mt-1 max-w-lg mx-auto">
        Claims are raised automatically when a patient whose category is set to <b>Card pays</b> is registered.
        No category is set that way yet, so nothing will ever arrive on this screen.
      </div>
      {(isAdmin || userRole === "admin") && (
        <Button label="Open Hospital Setup" icon="pi pi-external-link" outlined size="small" className="mt-3"
          onClick={() => navigate("/hospital-setup")} />
      )}
    </div>
  ) : status === "pending" ? "Nothing waiting to be submitted — every claim has been sent to the scheme."
    : status === "settled" ? "Nothing settled yet."
      : "No claims match this filter.";

  /**
   * The claims list, laid out like the Transactions screen: one card, gridlines, a paginator, sortable
   * columns and its filters in the table's own header. Same shape as the other money screens, so an
   * accountant moving between them is not relearning a table.
   */
  /**
   * The table's own header carries everything that shapes what is in it — the pile being viewed, the
   * date window, the search, and the action that applies to the whole pile. Filters that live above a
   * table drift away from it on a long screen; here they scroll with the rows they govern.
   */
  const tableHeader = (
    <div className="flex flex-col gap-2">
      <div className="flex items-center gap-2 flex-wrap">
        <SelectButton value={status} options={FILTERS} onChange={(e) => e.value && setStatus(e.value)}
          pt={{ button: { className: "py-1.5 px-3 text-sm" } }} />
        <span className="flex-1" />
        <Calendar value={range} onChange={(e) => setRange(e.value)} selectionMode="range" readOnlyInput
          placeholder="Visit date range" showButtonBar className="w-56" dateFormat="dd M yy" />
        <IconField iconPosition="left">
          <InputIcon className="pi pi-search" />
          <InputText value={search} onChange={(e) => setSearch(e.target.value)}
            placeholder="Patient, voucher, receipt, card…" className="w-64" />
        </IconField>
        {(search || range) && (
          <Button icon="pi pi-filter-slash" size="small" text tooltip="Clear filters" tooltipOptions={{ position: "left" }}
            onClick={() => { setSearch(""); setRange(null); }} />
        )}
      </div>

      <div className="flex items-center gap-3 flex-wrap">
        <span className="text-xs font-normal text-gray-500">
          <b className="text-gray-700">{countLabel(totals.count)}</b>
          {totals.amount > 0 ? <> · <b className="text-gray-700">{pkr(totals.amount)}</b></> : null}
          {STATUS[status]?.hint ? <span className="ml-1">{STATUS[status].hint}</span> : null}
        </span>
        {/* WHOLE-PILE ACTIONS. Submitting a month of claims is one job, not forty. */}
        {canAct && rows.length > 0 && status === "pending" && (
          <Button label={`Submit all ${countLabel(rows.length)}`} icon="pi pi-send" size="small" className="ml-auto"
            onClick={() => { setSubmitDlg({ ids: rows.map((c) => c._id) }); setBatchRef(""); }} />
        )}
        {canAct && rows.length > 0 && status === "submitted" && (
          <Button label={`Mark all ${countLabel(rows.length)} received`} icon="pi pi-check" size="small" severity="success"
            className="ml-auto" loading={busy} onClick={() => receiveInFull(rows)} />
        )}
      </div>

      {bulkBar}
    </div>
  );

  const claimsTable = (
    <div className="card">
      <DataTable
        header={tableHeader}
        value={rows}
        loading={loading}
        dataKey="_id"
        selection={selectable ? selected : null}
        onSelectionChange={(e) => setSelected(e.value)}
        selectionMode={selectable ? "checkbox" : null}
        emptyMessage={emptyClaims}
        showGridlines
        stripedRows
        rowHover
        paginator
        rows={pageSize}
        onPage={(e) => setPageSize(e.rows)}
        rowsPerPageOptions={[10, 25, 50]}
        paginatorTemplate="FirstPageLink PrevPageLink PageLinks NextPageLink LastPageLink RowsPerPageDropdown CurrentPageReport"
        currentPageReportTemplate="{first}–{last} of {totalRecords}"
        size="small"
        removableSort
        rowClassName={(c) => (c.fundedBy === "patient" ? "hms-claim-patient" : "")}
      >
        {selectable && <Column selectionMode="multiple" headerStyle={{ width: "3rem" }} />}
        <Column header="S. No" body={(c, o) => o.rowIndex + 1} style={{ width: "4.5rem" }} />
        <Column field="claimRef" header="Voucher" sortable style={{ width: "8rem" }}
          body={(c) => <span className="font-mono text-xs font-semibold">{c.claimRef}</span>} />
        <Column field="patient.name" header="Patient" sortable body={patientBody} />
        <Column field="visitDate" header="Visit" sortable body={visitBody} />
        <Column field="fundedBy" header="Funded by" sortable body={fundedBody} style={{ width: "9.5rem" }} />
        <Column field="amount" header="Amount" sortable body={amountBody} style={{ width: "9rem" }}
          headerStyle={{ textAlign: "right" }} />
        <Column field="status" header="Status" sortable body={(c) => statusTag(c.status)} style={{ width: "9rem" }} />
        <Column field="batch.ref" header="Batch" sortable style={{ width: "8rem" }}
          body={(c) => <span className="text-xs text-gray-500">{c.batch?.ref || "—"}</span>} />
        <Column header="Actions" body={rowActions} style={{ width: "17rem" }} />
      </DataTable>
    </div>
  );

  // ---- Refunds tab: only what a patient is owed, with the cash consequence spelled out ----------
  const refundRows = rows.filter((c) => c.status === "refund_due");
  // Typed off a thermal slip, so case and stray spaces are forgiven — nothing else is.
  const receiptMatches = !!refundDlg
    && refundReceipt.trim().toLowerCase() === `${refundDlg.receiptNumber || ""}`.trim().toLowerCase();
  const refundsTab = (
    <div className="flex flex-col gap-2 h-full">
      <Message
        severity="warn"
        className="justify-start"
        text="These patients paid at the desk because their card was not active. The scheme has now paid, so the money is theirs — it leaves the drawer and shows in the day's closing as cash out."
      />
      <DataTable value={refundRows} loading={loading} dataKey="_id" scrollable scrollHeight="flex" size="small"
        emptyMessage="Nobody is waiting on a refund.">
        <Column field="claimRef" header="Claim" style={{ width: "7rem" }}
          body={(c) => <span className="font-mono text-xs">{c.claimRef}</span>} />
        <Column header="Patient" body={patientBody} />
        <Column header="Visit" body={visitBody} />
        <Column header="They paid" style={{ width: "8rem" }} body={(c) => <b>{pkr(c.amount)}</b>} />
        <Column header="Scheme paid" style={{ width: "9rem" }}
          body={(c) => {
            const got = Number(c.receipt?.amount) || 0;
            const short = got < Number(c.amount);
            return <span style={{ color: short ? "#b45309" : "#15803d" }}>{pkr(got)}{short ? " (short)" : ""}</span>;
          }} />
        <Column header="" style={{ width: "10rem" }}
          body={(c) => canAct && (
            <Button label="Refund" icon="pi pi-replay" size="small" severity="danger" className="w-full"
              onClick={() => { setRefundDlg(c); setSlipRef(""); setRefundInFull(false); setRefundReceipt(""); }} />
          )} />
      </DataTable>
    </div>
  );

  return (
    <div ref={screenRef} className="w-full flex flex-col" style={{ height: screenHeight }}>
      <ConfirmDialog />

      {/* Header */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="flex items-center gap-3">
          <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: "#0369a1", color: "#fff" }}>
            <i className="pi pi-id-card" style={{ fontSize: "1.3rem" }} />
          </span>
          <div>
            <div className="text-2xl font-bold leading-tight">Health Card Claims</div>
            <div className="text-sm text-gray-500">Money the scheme owes the hospital — and what it owes back to patients.</div>
          </div>
        </div>
        <Button icon="pi pi-refresh" label="Refresh" outlined size="small" onClick={load} loading={loading} />
      </div>

      {/* Read-only is stated, not implied by missing buttons — an accountant who cannot act should
          know it is a permission, not a bug. */}
      {!canAct && (
        <Message severity="info" className="justify-start mb-3"
          text="You can see the claims but not act on them. Submitting, recording receipts and paying refunds need the Health Card Claims permission." />
      )}

      {/* The three numbers an accountant watches. Each one filters the list below it. */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 mb-3">
        <Tile icon="pi pi-inbox" tint="#fef3c7" ink="#b45309" label="To submit"
          value={pkr(summary?.outstanding)} sub={countLabel(summary?.countByStatus?.pending || 0)}
          empty={!summary?.countByStatus?.pending}
          active={tab === 0 && status === "pending"} onClick={() => { setStatus("pending"); setTab(0); }} />
        <Tile icon="pi pi-clock" tint="#e0f2fe" ink="#0369a1" label="Awaiting payment"
          value={pkr(summary?.awaiting)} sub={countLabel(summary?.countByStatus?.submitted || 0)}
          empty={!summary?.countByStatus?.submitted}
          active={tab === 0 && status === "submitted"} onClick={() => { setStatus("submitted"); setTab(0); }} />
        <Tile icon="pi pi-replay" tint="#fee2e2" ink="#b91c1c" label="Refunds due to patients"
          value={pkr(summary?.refundsDue)} sub={countLabel(summary?.countByStatus?.refund_due || 0, "patient", "patients")}
          empty={!summary?.countByStatus?.refund_due}
          active={tab === 1} onClick={() => { setStatus("refund_due"); setTab(1); }} />
        <Tile icon="pi pi-check-circle" tint="#dcfce7" ink="#15803d" label="Settled"
          value={pkr(summary?.byStatus?.settled)} sub={countLabel(summary?.countByStatus?.settled || 0)}
          empty={!summary?.countByStatus?.settled}
          active={tab === 0 && status === "settled"} onClick={() => { setStatus("settled"); setTab(0); }} />
      </div>

      <TabView activeIndex={tab} onTabChange={(e) => { setTab(e.index); if (e.index === 1) setStatus("refund_due"); }}
        className="flex-1 min-h-0 hms-fill-tabs">
        <TabPanel header="Claims" leftIcon="pi pi-list mr-2">
          {claimsTable}
        </TabPanel>

        <TabPanel header={`Refunds due${summary?.countByStatus?.refund_due ? ` (${summary.countByStatus.refund_due})` : ""}`} leftIcon="pi pi-replay mr-2">
          {refundsTab}
        </TabPanel>

        {/* ---- Cards: correct a status the desk got wrong, before it costs a patient money ---- */}
        <TabPanel header="Cards" leftIcon="pi pi-id-card mr-2">
          <div className="flex flex-col gap-2 h-full">
            <div className="flex items-center gap-2 flex-wrap">
              <IconField iconPosition="left">
                <InputIcon className="pi pi-search" />
                <InputText value={cardSearch} onChange={(e) => setCardSearch(e.target.value)}
                  placeholder="Card number, patient name or ID…" className="w-72" />
              </IconField>
              <Button icon="pi pi-refresh" outlined size="small" onClick={loadCards} loading={cardsLoading} />
              <span className="text-xs text-gray-500">
                A card belongs to exactly one patient, so the patient record is the registry. Changing a status
                here changes what the desk collects on their next visit.
              </span>
            </div>
            <DataTable value={cards} loading={cardsLoading} dataKey="_id" scrollable scrollHeight="flex" size="small"
              emptyMessage={cardSearch.trim() ? "No card matches that search." : "No card-carrying patients yet."}>
              <Column header="Patient" body={(p) => (
                <div className="min-w-0">
                  <div className="font-medium truncate">{p.name}</div>
                  <div className="text-[11px] text-gray-500 truncate">{[p.patient_id, p.phone].filter(Boolean).join(" · ")}</div>
                </div>
              )} />
              <Column header="Card" body={(p) => (
                <div className="min-w-0">
                  <div className="font-mono text-xs">{p.cardNumber}</div>
                  <div className="text-[11px] text-gray-500 truncate">{p.patientType || "—"}</div>
                </div>
              )} />
              <Column header="Status" style={{ width: "11rem" }} body={(p) => {
                const s = p.cardStatus === "active" || p.cardStatus === "inactive" ? p.cardStatus : "unknown";
                return (
                  <Tag rounded
                    value={s === "active" ? "Active" : s === "inactive" ? "Not active" : "Never checked"}
                    severity={s === "active" ? "success" : s === "inactive" ? "warning" : undefined} />
                );
              }} />
              <Column header="Last checked" style={{ width: "14rem" }} body={(p) => (
                <span className="text-[11px] text-gray-500">
                  {p.cardStatusAt ? `${fmtWhen(p.cardStatusAt)}${p.cardStatusBy ? ` · ${p.cardStatusBy}` : ""}` : "—"}
                </span>
              )} />
              <Column header="" style={{ width: "13rem" }} body={(p) => canAct && (
                <div className="flex items-center gap-1 justify-end">
                  <Button label="Active" icon="pi pi-check" size="small" outlined severity="success"
                    disabled={p.cardStatus === "active"} loading={savingCard === p._id}
                    onClick={() => setCardStatus(p, "active")} />
                  <Button label="Not active" icon="pi pi-times" size="small" outlined severity="warning"
                    disabled={p.cardStatus === "inactive"} loading={savingCard === p._id}
                    onClick={() => setCardStatus(p, "inactive")} />
                </div>
              )} />
            </DataTable>
          </div>
        </TabPanel>
      </TabView>

      {/* ---- Submit a batch ---- */}
      <Dialog header="Submit to the scheme" visible={!!submitDlg} style={{ width: 460 }} modal
        onHide={() => setSubmitDlg(null)}
        footer={
          <>
            <Button label="Cancel" text onClick={() => setSubmitDlg(null)} />
            <Button label="Mark submitted" icon="pi pi-send" loading={busy} disabled={!batchRef.trim()} onClick={doSubmit} />
          </>
        }>
        <div className="space-y-3">
          <div className="text-sm text-gray-600">
            {countLabel(submitDlg?.ids?.length || 0)} are being sent to the scheme. The batch reference is how their
            reply is matched back to these claims, so it is required.
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold">Batch reference *</label>
            <InputText value={batchRef} onChange={(e) => setBatchRef(e.target.value)} autoFocus
              placeholder="e.g. HC-2026-08-A" className="w-full" />
          </div>
        </div>
      </Dialog>

      {/* ---- Record a receipt ---- */}
      <Dialog header="Record what the scheme paid" visible={!!receiveDlg} style={{ width: 620 }} modal
        onHide={() => setReceiveDlg(null)}
        footer={
          <>
            <Button label="Cancel" text onClick={() => setReceiveDlg(null)} />
            <Button label="Record receipt" icon="pi pi-check" severity="success" loading={busy} onClick={doReceive} />
          </>
        }>
        <div className="space-y-3">
          <div className="text-sm text-gray-600">
            Leave an amount untouched if the claim was paid in full. A short payment is recorded as it is — the
            shortfall stays visible instead of being rounded away.
          </div>
          <div className="flex flex-col gap-1.5">
            <label className="text-sm font-semibold">Payment / cheque reference</label>
            <InputText value={paymentRef} onChange={(e) => setPaymentRef(e.target.value)} placeholder="e.g. CHQ-449120" className="w-full" />
          </div>
          <div className="max-h-64 overflow-auto rounded-lg" style={{ border: "1px solid #e5e7eb" }}>
            {(receiveDlg?.claims || []).map((c) => (
              <div key={c._id} className="flex items-center gap-2 px-3 py-2" style={{ borderBottom: "1px solid #f1f5f9" }}>
                <div className="min-w-0 flex-1">
                  <div className="text-sm font-medium truncate">{c.patient?.name} <span className="font-mono text-[11px] text-gray-400">{c.claimRef}</span></div>
                  <div className="text-[11px] text-gray-500">Claimed {pkr(c.amount)}{c.fundedBy === "patient" ? " · patient is owed this back" : ""}</div>
                </div>
                <InputNumber value={amounts[c._id] ?? c.amount} onValueChange={(e) => setAmounts((a) => ({ ...a, [c._id]: e.value }))}
                  mode="decimal" min={0} max={Number(c.amount) || 0} inputStyle={{ width: 110, textAlign: "right" }} />
              </div>
            ))}
          </div>
        </div>
      </Dialog>

      {/* ---- Refund a patient ---- */}
      <Dialog header="Refund the patient" visible={!!refundDlg} style={{ width: 520 }} modal
        onHide={() => setRefundDlg(null)}
        footer={
          <>
            <Button label="Cancel" text onClick={() => setRefundDlg(null)} />
            <Button label="Pay & print slip" icon="pi pi-replay" severity="danger" loading={busy}
              disabled={!receiptMatches} onClick={doRefund} />
          </>
        }>
        {refundDlg && (() => {
          const paid = Number(refundDlg.amount) || 0;
          const got = Number(refundDlg.receipt?.amount) || 0;
          const shortfall = Math.max(0, paid - got);
          const amount = refundInFull ? paid : Math.min(paid, got);
          return (
            <div className="space-y-3">
              <div className="rounded-lg p-3" style={{ background: "#fef2f2", border: "1px solid #fecaca" }}>
                <div className="font-semibold">{refundDlg.patient?.name}</div>
                <div className="text-xs text-gray-600 mt-0.5">
                  {refundDlg.patient?.patient_id} · card {refundDlg.card?.number || "—"} · visit {fmtDate(refundDlg.visitDate)}
                </div>
                <div className="flex items-center justify-between mt-2 text-sm">
                  <span>They paid</span><b>{pkr(paid)}</b>
                </div>
                <div className="flex items-center justify-between text-sm">
                  <span>Scheme paid</span><b>{pkr(got)}</b>
                </div>
                <div className="flex items-center justify-between mt-1 pt-1 text-base" style={{ borderTop: "1px dashed #fecaca" }}>
                  <span className="font-semibold">Hand over</span>
                  <b style={{ color: "#b91c1c" }}>{pkr(amount)}</b>
                </div>
              </div>

              {shortfall > 0 && (
                <div className="flex items-start gap-2 rounded-lg p-2.5" style={{ background: "#fffbeb", border: "1px solid #fde68a" }}>
                  <InputSwitch checked={refundInFull} onChange={(e) => setRefundInFull(e.value)} />
                  <div className="text-xs" style={{ color: "#92400e" }}>
                    <b>Refund the full {pkr(paid)} anyway</b> — the scheme paid {pkr(got)}, so the hospital would absorb
                    the {pkr(shortfall)} shortfall. It is recorded on the claim as absorbed, not hidden in the refund.
                  </div>
                </div>
              )}

              {/* THE CHECK. Cash is about to leave the drawer for a visit that may be months old, to
                  someone entitled to it only because of that visit — so the accountant reads the
                  receipt number off the patient's own slip. The server refuses a mismatch too; this
                  is only the friendly half of it. */}
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-semibold">Receipt number from the patient&apos;s slip *</label>
                <InputText value={refundReceipt} onChange={(e) => setRefundReceipt(e.target.value)} autoFocus
                  placeholder="e.g. T-249775-2026" className="w-full"
                  style={refundReceipt.trim() && !receiptMatches ? { borderColor: "#ef4444" } : undefined} />
                {refundReceipt.trim() && !receiptMatches ? (
                  <small className="text-red-500">This is not the receipt for this claim — check the patient&apos;s slip.</small>
                ) : (
                  <small className="text-gray-500">Ask the patient for the slip they were given on the day of the visit.</small>
                )}
              </div>
              <div className="flex flex-col gap-1.5">
                <label className="text-sm font-semibold">Voucher number <span className="text-gray-400 font-normal">(optional)</span></label>
                <InputText value={slipRef} onChange={(e) => setSlipRef(e.target.value)} placeholder="Written on the refund slip the patient signs" className="w-full" />
              </div>
              <div className="text-xs text-gray-500">
                Paid in cash. The refund slip prints straight after; the patient signs it and the day&apos;s closing counts this as cash out.
              </div>
            </div>
          );
        })()}
      </Dialog>

      {/* Rendered off-screen only while printing — the slip the patient signs for. */}
      <div style={{ position: "fixed", left: -10000, top: 0 }}>
        <div ref={slipRef_}>{printing && <RefundSlip claim={printing} settings={settings} />}</div>
      </div>
    </div>
  );
};

export default HealthCardClaims;
