import { useContext, useEffect, useState } from "react";
import { TabView, TabPanel } from "primereact/tabview";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Calendar } from "primereact/calendar";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { usePharmacy } from "../hooks/usePharmacy";
import { useAuth } from "@/hooks/useAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { DispenseRefundDialog } from "./DispenseRefundDialog";
import { DispenseSettleDialog } from "./DispenseSettleDialog";

const PAYMENT_STATUS_META = {
  paid: { severity: "success", label: "Paid" },
  partial: { severity: "warning", label: "Partial" },
  unpaid: { severity: "danger", label: "Unpaid" },
};

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : "—");
const pad = (n) => `${n}`.padStart(2, "0");
const ymd = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

const PERIOD_TYPES = [
  { label: "Day", value: "day" },
  { label: "Month", value: "month" },
  { label: "Year", value: "year" },
  { label: "Custom Range", value: "custom" },
];

/** The day/month/year/custom-range filter shared by both report tabs below. */
const PeriodFilter = ({ periodType, setPeriodType, day, setDay, month, setMonth, year, setYear, range, setRange }) => (
  <div className="flex flex-wrap items-end gap-2">
    <div className="w-40">
      <div className="text-xs text-gray-500 mb-1">Period</div>
      <Dropdown value={periodType} options={PERIOD_TYPES} onChange={(e) => setPeriodType(e.value)} className="w-full" />
    </div>
    {periodType === "day" && (
      <div><div className="text-xs text-gray-500 mb-1">Date</div><Calendar value={day} onChange={(e) => setDay(e.value)} dateFormat="dd-M-yy" showIcon /></div>
    )}
    {periodType === "month" && (
      <div><div className="text-xs text-gray-500 mb-1">Month</div><Calendar value={month} onChange={(e) => setMonth(e.value)} view="month" dateFormat="M-yy" showIcon /></div>
    )}
    {periodType === "year" && (
      <div><div className="text-xs text-gray-500 mb-1">Year</div><Calendar value={year} onChange={(e) => setYear(e.value)} view="year" dateFormat="yy" showIcon /></div>
    )}
    {periodType === "custom" && (
      <>
        <div><div className="text-xs text-gray-500 mb-1">From</div><Calendar value={range[0]} onChange={(e) => setRange([e.value, range[1]])} dateFormat="dd-M-yy" showIcon /></div>
        <div><div className="text-xs text-gray-500 mb-1">To</div><Calendar value={range[1]} onChange={(e) => setRange([range[0], e.value])} dateFormat="dd-M-yy" showIcon /></div>
      </>
    )}
  </div>
);

const periodParams = (periodType, day, month, year, range) => {
  if (periodType === "month") return { period: "month", month: `${month.getFullYear()}-${pad(month.getMonth() + 1)}` };
  if (periodType === "year") return { period: "year", year: `${year.getFullYear()}` };
  if (periodType === "custom") return { period: "custom", startDate: range[0] ? ymd(range[0]) : "", endDate: range[1] ? ymd(range[1]) : "" };
  return { period: "day", date: ymd(day) };
};

const StockSummaryTab = ({ categories }) => {
  const { getStockSummary, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [periodType, setPeriodType] = useState("day");
  const [day, setDay] = useState(new Date());
  const [month, setMonth] = useState(new Date());
  const [year, setYear] = useState(new Date());
  const [range, setRange] = useState([null, null]);
  const [categoryId, setCategoryId] = useState(null);
  const [filter, setFilter] = useState("");
  const [rows, setRows] = useState([]);
  const [window, setWindowRange] = useState({ startDate: "", endDate: "" });

  const load = async () => {
    try {
      const params = { ...periodParams(periodType, day, month, year, range), category_id: categoryId || "", filter };
      const r = await getStockSummary(params);
      setRows(r?.rows || []);
      setWindowRange({ startDate: r?.startDate, endDate: r?.endDate });
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the stock report", life: 4000 });
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [periodType, day, month, year, range, categoryId, filter]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <PeriodFilter periodType={periodType} setPeriodType={setPeriodType} day={day} setDay={setDay} month={month} setMonth={setMonth} year={year} setYear={setYear} range={range} setRange={setRange} />
        <div className="w-48">
          <div className="text-xs text-gray-500 mb-1">Category</div>
          <Dropdown value={categoryId} options={categories} optionLabel="name" optionValue="_id" onChange={(e) => setCategoryId(e.value)} showClear placeholder="All categories" className="w-full" />
        </div>
        <div className="w-56">
          <div className="text-xs text-gray-500 mb-1">Search</div>
          <InputText value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Medicine, formula, company…" className="w-full" />
        </div>
      </div>
      {window.startDate ? (
        <div className="text-xs text-gray-500">In/Out shown for {window.startDate === window.endDate ? window.startDate : `${window.startDate} to ${window.endDate}`}. Remaining is current, as of now.</div>
      ) : null}
      <DataTable value={rows} loading={isLoading} paginator rows={10} emptyMessage="No medicines match this filter.">
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="name" header="Medicine" />
        <Column field="category" header="Category" />
        <Column header="Remaining (packs)" body={(r) => <span className="font-semibold">{r.remaining}</span>} />
        <Column header="Stock In" body={(r) => <span className="text-green-700">{r.stockIn}</span>} />
        <Column header="Stock Out" body={(r) => <span className="text-red-700">{r.stockOut}</span>} />
        <Column header="Status" body={(r) => <Tag severity={r.lowStock ? "danger" : "success"} value={r.lowStock ? "Low / Out" : "OK"} />} />
      </DataTable>
    </div>
  );
};

const DispenseLogTab = ({ categories }) => {
  const { getDispenses, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isAdmin, userPermissions } = useAuth();
  const canDispense = isAdmin || !!userPermissions?.pharmacydispense?.create;
  const [periodType, setPeriodType] = useState("day");
  const [day, setDay] = useState(new Date());
  const [month, setMonth] = useState(new Date());
  const [year, setYear] = useState(new Date());
  const [range, setRange] = useState([null, null]);
  const [categoryId, setCategoryId] = useState(null);
  const [filter, setFilter] = useState("");
  const [records, setRecords] = useState([]);
  const [recordsCount, setRecordsCount] = useState(0);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [refundDialog, setRefundDialog] = useState({ visible: false, row: null });
  const [settleDialog, setSettleDialog] = useState({ visible: false, row: null });
  // No category/text filter → the server pages straight off its date index (same DB-side skip/limit
  // the Patients/Products/Stock lists use), since even one window (a whole year, say) can run into the
  // thousands. A filter still needs the whole window scanned server-side, so that path keeps the
  // existing client-side paging over everything matched.
  const lazy = !categoryId && !filter;

  const load = async (page, rowsPerPage) => {
    try {
      const p = periodParams(periodType, day, month, year, range);
      const params = { startDate: p.startDate || p.date || (p.month ? `${p.month}-01` : "") || (p.year ? `${p.year}-01-01` : ""), category_id: categoryId || "", filter };
      // Build the exact window the same way the server does, by period type.
      if (p.period === "month") { params.startDate = `${p.month}-01`; params.endDate = new Date(Number(p.month.split("-")[0]), Number(p.month.split("-")[1]), 0).toISOString().slice(0, 10); }
      else if (p.period === "year") { params.startDate = `${p.year}-01-01`; params.endDate = `${p.year}-12-31`; }
      else if (p.period === "custom") { params.startDate = p.startDate; params.endDate = p.endDate; }
      else { params.startDate = p.date; params.endDate = p.date; }
      if (lazy) { params.page = page; params.rows = rowsPerPage; }
      const r = await getDispenses(params);
      setRecords(r?.dispenses || []);
      setRecordsCount(Number(r?.dispensesCount) || 0);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the dispense log", life: 4000 });
    }
  };
  useEffect(() => { setFirst(0); load(0, rows); }, [periodType, day, month, year, range, categoryId, filter, rows]); // eslint-disable-line react-hooks/exhaustive-deps

  const itemsBody = (r) => (
    <div className="text-sm">
      {(r.items || []).map((i, idx) => (
        <div key={idx}>
          {i.productName} <span className="text-gray-400">x{i.qty} {i.unit === "piece" ? "piece(s)" : "pack(s)"}</span>
          {i.refundedQtyUnits > 0 && <span className="text-xs text-red-500 ml-1">(refunded some)</span>}
        </div>
      ))}
    </div>
  );

  const amountBody = (r) => {
    if (r.hospitalType !== "private") return <span className="text-gray-400">Free</span>;
    const net = (r.netAmount ?? r.totalAmount) - (r.refundedAmount || 0);
    return (
      <div className="text-sm">
        <div className="font-semibold">{fmtMoney(net)}</div>
        {r.refundedAmount > 0 && <div className="text-xs text-red-500">−{fmtMoney(r.refundedAmount)} refunded</div>}
      </div>
    );
  };
  const statusBody = (r) => {
    if (r.hospitalType !== "private") return null;
    const meta = PAYMENT_STATUS_META[r.paymentStatus] || PAYMENT_STATUS_META.paid;
    return (
      <div>
        <Tag severity={meta.severity} value={meta.label} />
        {r.amountDue > 0 && <div className="text-xs text-gray-500 mt-1">Due {fmtMoney(r.amountDue)}</div>}
      </div>
    );
  };
  const actionsBody = (r) => {
    if (!canDispense) return null;
    const canRefund = r.items.some((i) => i.qtyUnits - (i.refundedQtyUnits || 0) > 0);
    return (
      <div className="flex gap-1">
        {canRefund && <Button icon="pi pi-undo" rounded text size="small" severity="danger" title="Refund / return to stock"
          onClick={() => setRefundDialog({ visible: true, row: r })} />}
        {r.hospitalType === "private" && r.amountDue > 0 && (
          <Button icon="pi pi-wallet" rounded text size="small" severity="warning" title="Settle dues"
            onClick={() => setSettleDialog({ visible: true, row: r })} />
        )}
      </div>
    );
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <PeriodFilter periodType={periodType} setPeriodType={setPeriodType} day={day} setDay={setDay} month={month} setMonth={setMonth} year={year} setYear={setYear} range={range} setRange={setRange} />
        <div className="w-48">
          <div className="text-xs text-gray-500 mb-1">Category</div>
          <Dropdown value={categoryId} options={categories} optionLabel="name" optionValue="_id" onChange={(e) => setCategoryId(e.value)} showClear placeholder="All categories" className="w-full" />
        </div>
        <div className="w-56">
          <div className="text-xs text-gray-500 mb-1">Search</div>
          <InputText value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="Patient or medicine name…" className="w-full" />
        </div>
      </div>
      <DataTable
        value={records}
        loading={isLoading}
        lazy={lazy}
        paginator
        totalRecords={lazy ? recordsCount : undefined}
        first={first}
        rows={rows}
        rowsPerPageOptions={[10, 25, 50]}
        onPage={(e) => { setFirst(e.first); setRows(e.rows); if (lazy) load(e.first / e.rows, e.rows); }}
        emptyMessage="No medicines dispensed in this period."
      >
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column header="Date" body={(r) => new Date(r.dispensedAt).toLocaleString()} />
        <Column header="Patient" body={(r) => (<div><div className="font-medium">{r.patientName}</div><div className="text-xs text-gray-500">{r.patientRef}</div></div>)} />
        <Column header="Medicines" body={itemsBody} />
        <Column header="Amount" body={amountBody} />
        <Column header="Status" body={statusBody} />
        <Column header="Dispensed By" field="dispensedByName" />
        <Column header="" body={actionsBody} style={{ width: "5rem" }} />
      </DataTable>
      <DispenseRefundDialog
        visible={refundDialog.visible}
        dispense={refundDialog.row}
        onHide={() => setRefundDialog({ visible: false, row: null })}
        onSuccess={() => { setRefundDialog({ visible: false, row: null }); load(first / rows, rows); }}
      />
      <DispenseSettleDialog
        visible={settleDialog.visible}
        dispense={settleDialog.row}
        onHide={() => setSettleDialog({ visible: false, row: null })}
        onSuccess={() => { setSettleDialog({ visible: false, row: null }); load(first / rows, rows); }}
      />
    </div>
  );
};

const BUCKET_META = {
  expired: { severity: "danger", label: "Expired" },
  critical: { severity: "danger", label: "≤ 30 days" },
  warning: { severity: "warning", label: "≤ 90 days" },
};

/** Batches already expired or expiring soon — a stock-safety screen, not a money one; the write-off
 * (cost) value column only appears for someone who can see purchase cost (Super Admin). */
const ExpiryAlertsTab = () => {
  const { getExpiryReport, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [rows, setRows] = useState([]);
  const [summary, setSummary] = useState({ expiredCount: 0, criticalCount: 0, warningCount: 0 });
  const [showCost, setShowCost] = useState(false);

  const load = async () => {
    try {
      const r = await getExpiryReport();
      setRows(r?.rows || []);
      setSummary(r?.summary || {});
      setShowCost(!!r?.showCost);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load expiry alerts", life: 4000 });
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const statusBody = (r) => {
    const meta = BUCKET_META[r.bucket] || BUCKET_META.warning;
    return <Tag severity={meta.severity} value={meta.label} />;
  };

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 text-sm">
        <Tag severity="danger" value={`Expired: ${summary.expiredCount || 0}`} />
        <Tag severity="danger" value={`≤ 30 days: ${summary.criticalCount || 0}`} />
        <Tag severity="warning" value={`≤ 90 days: ${summary.warningCount || 0}`} />
        {showCost && (
          <span className="text-gray-500">
            Write-off value — expired {fmtMoney(summary.expiredValue)}, ≤30d {fmtMoney(summary.criticalValue)}, ≤90d {fmtMoney(summary.warningValue)}
          </span>
        )}
      </div>
      <DataTable value={rows} loading={isLoading} paginator rows={10} emptyMessage="Nothing expired or expiring soon.">
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="name" header="Medicine" />
        <Column field="category" header="Category" />
        <Column field="batchNumber" header="Batch" />
        <Column field="distributor" header="Supplier" />
        <Column header="Expiry" body={(r) => fmtDate(r.expiryDate)} />
        <Column header="Remaining" field="remaining" />
        <Column header="Status" body={statusBody} />
        {showCost && <Column header="Write-off Value" body={(r) => fmtMoney(r.costValue)} />}
      </DataTable>
    </div>
  );
};

/** Medicines at or below their reorder threshold, or fully out — aggregated per medicine across batches. */
const LowStockTab = () => {
  const { getLowStockReport, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [rows, setRows] = useState([]);
  const [counts, setCounts] = useState({ outCount: 0, lowCount: 0 });

  const load = async () => {
    try {
      const r = await getLowStockReport();
      setRows(r?.rows || []);
      setCounts({ outCount: r?.outCount || 0, lowCount: r?.lowCount || 0 });
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the low-stock report", life: 4000 });
    }
  };
  useEffect(() => { load(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 text-sm">
        <Tag severity="danger" value={`Out of stock: ${counts.outCount}`} />
        <Tag severity="warning" value={`Low: ${counts.lowCount}`} />
      </div>
      <DataTable value={rows} loading={isLoading} paginator rows={10} emptyMessage="Nothing is low or out of stock.">
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="name" header="Medicine" />
        <Column field="category" header="Category" />
        <Column header="Remaining" field="remaining" />
        <Column header="Reorder point" field="threshold" />
        <Column header="Status" body={(r) => <Tag severity={r.status === "out" ? "danger" : "warning"} value={r.status === "out" ? "Out of stock" : "Low"} />} />
        <Column header="Suggested reorder" field="reorderSuggestion" />
      </DataTable>
    </div>
  );
};

/** Total value of what's currently in hand, at purchase cost — Super Admin only, applies to both
 * government and private hospitals (a government hospital still has to account for its stock's value). */
const ValuationTab = ({ categories }) => {
  const { getValuationReport, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [categoryId, setCategoryId] = useState(null);
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({ remaining: 0, costValue: 0, retailValue: 0 });
  const [hospitalType, setHospitalType] = useState("government");

  const load = async () => {
    try {
      const r = await getValuationReport({ category_id: categoryId || "" });
      setRows(r?.rows || []);
      setTotals(r?.totals || {});
      setHospitalType(r?.hospitalType || "government");
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load stock valuation", life: 4000 });
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [categoryId]);

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-end gap-2">
        <div className="w-48">
          <div className="text-xs text-gray-500 mb-1">Category</div>
          <Dropdown value={categoryId} options={categories} optionLabel="name" optionValue="_id" onChange={(e) => setCategoryId(e.value)} showClear placeholder="All categories" className="w-full" />
        </div>
        <Tag severity="info" value={`Total at cost: ${fmtMoney(totals.costValue)}`} />
        {hospitalType === "private" && <Tag severity="success" value={`Total at retail: ${fmtMoney(totals.retailValue)}`} />}
      </div>
      <DataTable value={rows} loading={isLoading} paginator rows={10} emptyMessage="No stock in hand.">
        <Column field="name" header="Medicine" />
        <Column field="category" header="Category" />
        <Column header="Remaining" field="remaining" />
        <Column header="Value at cost" body={(r) => fmtMoney(r.costValue)} />
        {hospitalType === "private" && <Column header="Value at retail" body={(r) => fmtMoney(r.retailValue)} />}
      </DataTable>
    </div>
  );
};

/** Revenue/cost/profit by medicine — Super Admin, private hospitals only (government dispenses for
 * free, so there is nothing to show). */
const ProfitTab = () => {
  const { getProfitReport, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [periodType, setPeriodType] = useState("month");
  const [day, setDay] = useState(new Date());
  const [month, setMonth] = useState(new Date());
  const [year, setYear] = useState(new Date());
  const [range, setRange] = useState([null, null]);
  const [applicable, setApplicable] = useState(true);
  const [rows, setRows] = useState([]);
  const [totals, setTotals] = useState({ grossRevenue: 0, cost: 0, grossProfit: 0, netRevenue: 0 });

  const load = async () => {
    try {
      const params = periodParams(periodType, day, month, year, range);
      const r = await getProfitReport(params);
      setApplicable(r?.applicable !== false);
      setRows(r?.rows || []);
      setTotals(r?.totals || {});
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the profit report", life: 4000 });
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [periodType, day, month, year, range]);

  if (!applicable) {
    return (
      <div className="flex flex-col items-center gap-2 py-10 text-gray-400">
        <i className="pi pi-heart" style={{ fontSize: "1.5rem" }} />
        <span className="text-sm">This hospital dispenses medicines for free — there is no revenue or profit to report.</span>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <PeriodFilter periodType={periodType} setPeriodType={setPeriodType} day={day} setDay={setDay} month={month} setMonth={setMonth} year={year} setYear={setYear} range={range} setRange={setRange} />
      <div className="flex flex-wrap gap-3 text-sm items-center">
        <Tag severity="success" value={`Net revenue: ${fmtMoney(totals.netRevenue)}`} />
        <Tag severity="warning" value={`Cost: ${fmtMoney(totals.cost)}`} />
        <Tag severity="info" value={`Gross profit: ${fmtMoney(totals.grossProfit)}`} />
        <span className="text-gray-400 text-xs">Per-medicine figures below are gross of any checkout discount/fee; Net revenue above is the exact figure, after discounts/fees/refunds.</span>
      </div>
      <DataTable value={rows} loading={isLoading} paginator rows={10} emptyMessage="Nothing dispensed in this period.">
        <Column field="name" header="Medicine" />
        <Column field="category" header="Category" />
        <Column header="Units" field="qtyUnits" />
        <Column header="Revenue" body={(r) => fmtMoney(r.revenue)} />
        <Column header="Cost" body={(r) => fmtMoney(r.cost)} />
        <Column header="Profit" body={(r) => fmtMoney(r.profit)} />
      </DataTable>
    </div>
  );
};

/** Pharmacy reports: how much of each medicine remains / came in / went out, and who it was dispensed to. */
export const ReportsPanel = () => {
  const { getCategories } = usePharmacy();
  const { isAdmin } = useAuth();
  const [categories, setCategories] = useState([]);
  useEffect(() => { (async () => { try { const r = await getCategories(); setCategories(r?.categories || []); } catch { setCategories([]); } })(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="card p-2">
      <TabView>
        <TabPanel header="Stock Summary" leftIcon="pi pi-box mr-2">
          <StockSummaryTab categories={categories} />
        </TabPanel>
        <TabPanel header="Dispense Log" leftIcon="pi pi-history mr-2">
          <DispenseLogTab categories={categories} />
        </TabPanel>
        <TabPanel header="Expiry Alerts" leftIcon="pi pi-exclamation-triangle mr-2">
          <ExpiryAlertsTab />
        </TabPanel>
        <TabPanel header="Low Stock" leftIcon="pi pi-box mr-2">
          <LowStockTab />
        </TabPanel>
        {isAdmin && (
          <TabPanel header="Stock Valuation" leftIcon="pi pi-wallet mr-2">
            <ValuationTab categories={categories} />
          </TabPanel>
        )}
        {isAdmin && (
          <TabPanel header="Profit" leftIcon="pi pi-chart-line mr-2">
            <ProfitTab />
          </TabPanel>
        )}
      </TabView>
    </div>
  );
};
