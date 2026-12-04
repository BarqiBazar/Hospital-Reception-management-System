import { useState, useEffect, useMemo } from "react";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { useFeeReport } from "../hooks/useFeeReport";
import { useStaffOverview } from "../hooks/useStaffOverview";
import { BrandedLoader } from "@/components";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { pkr, toISODate, Tile, SectionHeader, barDataH, barOptsH } from "@/features/workspace/components/dashboardKit";

const ROLE_LABEL = { admin: "Med. Supt.", accountant: "Accountant", receptionist: "Receptionist" };

/**
 * Staff Overview (MS / Super Admin) — staff performance over a DATE RANGE with graphs. Filter to a
 * specific staff member to drill into their own collections (breakdown by category), or view all staff.
 */
export const StaffOverview = () => {
  const { getFeeReport, isLoading } = useFeeReport();
  const { getStaffOverview } = useStaffOverview();
  const [report, setReport] = useState(null);
  const [presence, setPresence] = useState(null);
  const [staffFilter, setStaffFilter] = useState("");
  const [rangeState, setRangeState] = useState([new Date(), new Date()]);

  const load = async (r = rangeState, staffId = staffFilter) => {
    const start = r?.[0] || new Date();
    const end = r?.[1] || start;
    setRangeState([start, end]);
    setReport(null);
    const [rep, pres] = await Promise.all([
      getFeeReport(toISODate(start), toISODate(end), staffId ? { receptionist: staffId } : {}),
      getStaffOverview(toISODate(new Date())),
    ]);
    setReport(rep);
    setPresence(pres);
  };
  useEffect(() => { load([new Date(), new Date()], ""); /* eslint-disable-next-line */ }, []);

  const onStaff = (id) => { setStaffFilter(id); load(rangeState, id); };

  const staffOptions = useMemo(() => {
    const roster = presence?.staff || [];
    return [{ label: "All staff", value: "" }, ...roster.map((s) => ({ label: `${s.name} · ${ROLE_LABEL[s.role] || s.role}`, value: s.id }))];
  }, [presence]);

  const filtered = !!staffFilter;
  const t = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const dim = filtered ? (report?.byCategory || []) : (report?.byReceptionist || []);
  const grand = dim.reduce((s, r) => s + (Number(r.total) || 0), 0);
  const snap = presence?.snapshot || {};
  const selectedName = staffOptions.find((o) => o.value === staffFilter)?.label?.split(" · ")[0];

  const shareBody = (r) => {
    const pct = grand ? Math.round((r.total / grand) * 100) : 0;
    return (
      <div className="flex items-center gap-2" style={{ minWidth: 110 }}>
        <div className="flex-1 h-1.5 rounded-full bg-gray-100 overflow-hidden"><div className="h-full rounded-full" style={{ width: `${pct}%`, background: "#2563eb" }} /></div>
        <span className="text-xs text-gray-500 w-8 text-right">{pct}%</span>
      </div>
    );
  };

  const nameHeader = filtered ? "Category" : "Staff";

  return (
    <div className="w-full space-y-4">
      {/* Header + filters */}
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <i className="pi pi-users" style={{ color: "#2563eb", fontSize: "1.2rem" }} />
          <span className="text-xl font-bold">Staff Overview</span>
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <Dropdown value={staffFilter} options={staffOptions} onChange={(e) => onStaff(e.value)} placeholder="All staff" filter style={{ minWidth: "15rem" }} />
          <DateRangeFilter onApply={(s, e) => load([s, e])} loading={isLoading} />
        </div>
      </div>

      {!report ? (
        <div className="card p-6"><BrandedLoader label="Loading staff overview…" /></div>
      ) : (
        <>
          {filtered && (
            <div className="hms-status hms-status--saved">
              <i className="pi pi-user" />
              <span>Showing <strong>{selectedName}</strong>'s collections for this period.</span>
              <button className="ml-auto text-sm font-semibold" style={{ color: "#2563eb" }} onClick={() => onStaff("")}>View all staff</button>
            </div>
          )}

          {/* KPIs */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-5 gap-3">
            <Tile label={filtered ? "Staff Member" : "Staff Present (today)"} value={filtered ? (selectedName || "—") : `${snap.presentCount ?? "—"}/${snap.staffTotal ?? "—"}`} tone="#16a34a" icon="pi pi-user" />
            <Tile label={filtered ? "Categories" : "Active in range"} value={dim.length} tone="#a855f7" icon="pi pi-tags" />
            <Tile label="Visits" value={t.visits} tone="#0891b2" icon="pi pi-ticket" />
            <Tile label="Revenue" value={pkr(t.revenue)} tone="#2563eb" icon="pi pi-wallet" />
            <Tile label="Cash" value={pkr(t.cash)} tone="#f59e0b" icon="pi pi-money-bill" />
          </div>

          {/* Chart + top */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title={filtered ? "Revenue by Category" : "Revenue by Staff"} hint={dim.length ? `${dim.length}` : ""} />
              <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
                {dim.length
                  ? <div style={{ height: Math.max(220, dim.length * 44), width: "100%" }}><Chart type="bar" data={barDataH(dim)} options={barOptsH} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No activity in this range.</div>}
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-star" title={filtered ? "Top Categories" : "Top Staff"} hint={grand ? pkr(grand) : ""} />
              <div className="flex-1">
                <DataTable value={dim.slice(0, 8)} size="small" stripedRows emptyMessage="No activity">
                  <Column field="name" header={nameHeader} />
                  <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} style={{ width: "8rem" }} />
                  <Column header="Share" body={shareBody} />
                </DataTable>
              </div>
            </div>
          </div>

          {/* Full breakdown */}
          <div className="card p-4">
            <SectionHeader icon="pi pi-list" title={filtered ? `${selectedName || "Staff"} — Breakdown` : "Staff Breakdown"} hint={`${t.visits} visits`} />
            <DataTable value={dim} size="small" stripedRows showGridlines emptyMessage="No activity in this range">
              <Column field="name" header={nameHeader} sortable />
              <Column field="count" header="Visits" sortable />
              <Column header="Cash" body={(r) => pkr(r.cash)} />
              <Column header="Digital" body={(r) => pkr(r.digital)} />
              <Column header="Health Card" body={(r) => pkr(r.program)} />
              <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} sortable sortField="total" />
            </DataTable>
          </div>
        </>
      )}
    </div>
  );
};
