import { useContext, useEffect, useState } from "react";
import { TabView, TabPanel } from "primereact/tabview";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Calendar } from "primereact/calendar";
import { Tag } from "primereact/tag";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;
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
  const [periodType, setPeriodType] = useState("day");
  const [day, setDay] = useState(new Date());
  const [month, setMonth] = useState(new Date());
  const [year, setYear] = useState(new Date());
  const [range, setRange] = useState([null, null]);
  const [categoryId, setCategoryId] = useState(null);
  const [filter, setFilter] = useState("");
  const [records, setRecords] = useState([]);

  const load = async () => {
    try {
      const p = periodParams(periodType, day, month, year, range);
      const params = { startDate: p.startDate || p.date || (p.month ? `${p.month}-01` : "") || (p.year ? `${p.year}-01-01` : ""), category_id: categoryId || "", filter };
      // Build the exact window the same way the server does, by period type.
      if (p.period === "month") { params.startDate = `${p.month}-01`; params.endDate = new Date(Number(p.month.split("-")[0]), Number(p.month.split("-")[1]), 0).toISOString().slice(0, 10); }
      else if (p.period === "year") { params.startDate = `${p.year}-01-01`; params.endDate = `${p.year}-12-31`; }
      else if (p.period === "custom") { params.startDate = p.startDate; params.endDate = p.endDate; }
      else { params.startDate = p.date; params.endDate = p.date; }
      const r = await getDispenses(params);
      setRecords(r?.dispenses || []);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load the dispense log", life: 4000 });
    }
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { load(); }, [periodType, day, month, year, range, categoryId, filter]);

  const itemsBody = (r) => (
    <div className="text-sm">
      {(r.items || []).map((i, idx) => (
        <div key={idx}>{i.productName} <span className="text-gray-400">x{i.qty} {i.unit === "piece" ? "piece(s)" : "pack(s)"}</span></div>
      ))}
    </div>
  );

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
      <DataTable value={records} loading={isLoading} paginator rows={10} emptyMessage="No medicines dispensed in this period.">
        <Column header="Date" body={(r) => new Date(r.dispensedAt).toLocaleString()} />
        <Column header="Patient" body={(r) => (<div><div className="font-medium">{r.patientName}</div><div className="text-xs text-gray-500">{r.patientRef}</div></div>)} />
        <Column header="Medicines" body={itemsBody} />
        <Column header="Amount" body={(r) => (r.hospitalType === "private" ? fmtMoney(r.totalAmount) : <span className="text-gray-400">Free</span>)} />
        <Column header="Dispensed By" field="dispensedByName" />
      </DataTable>
    </div>
  );
};

/** Pharmacy reports: how much of each medicine remains / came in / went out, and who it was dispensed to. */
export const ReportsPanel = () => {
  const { getCategories } = usePharmacy();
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
      </TabView>
    </div>
  );
};
