import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Calendar } from "primereact/calendar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { useStaffOverview } from "@/features/reports/hooks/useStaffOverview";
import { BrandedLoader } from "@/components";
import { pkr, toISODate, tint, Tile, SectionHeader, barDataH, barOptsH } from "./dashboardKit";

const fmtTime = (iso) => { if (!iso) return "—"; try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return "—"; } };
const initials = (name) => (name || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

const ROLE_TAG = {
  admin: { label: "Med. Supt.", severity: "info" },
  accountant: { label: "Accountant", severity: "success" },
  receptionist: { label: "Receptionist", severity: "warning" },
};

/**
 * Medical Superintendent hospital command-centre. Full-width, left/right layout for big screens:
 * the staff presence & workload table on the left, an at-a-glance sidebar (quick actions + presence
 * donut) on the right, and OPD graphs below. Presence is derived from logins + collections.
 */
export const MSWorkspace = ({ quickActions = [] }) => {
  const navigate = useNavigate();
  const { getStaffOverview } = useStaffOverview();
  const [date, setDate] = useState(new Date());
  const [data, setData] = useState(null);

  const load = async (d = date) => { setData(null); setData(await getStaffOverview(toISODate(d || new Date()))); };
  useEffect(() => { load(new Date()); /* eslint-disable-next-line */ }, []);

  const snap = data?.snapshot || {};
  const staff = data?.staff || [];
  const byOpd = data?.byOpd || [];
  const presencePct = snap.staffTotal ? Math.round((snap.presentCount / snap.staffTotal) * 100) : 0;

  const presenceChart = useMemo(() => ({
    labels: ["Present", "Absent"],
    datasets: [{ data: [snap.presentCount || 0, snap.absentCount || 0], backgroundColor: ["#16a34a", "#e5e7eb"], borderWidth: 0, hoverOffset: 4 }],
  }), [snap.presentCount, snap.absentCount]);
  const presenceOpts = { cutout: "74%", maintainAspectRatio: false, plugins: { legend: { display: false }, tooltip: { enabled: true } } };

  const statusBody = (r) => r.present
    ? <Tag value="Present" severity="success" icon="pi pi-check-circle" />
    : <Tag value="Absent" severity="danger" icon="pi pi-minus-circle" />;
  const roleBody = (r) => { const t = ROLE_TAG[r.role] || { label: r.role, severity: "secondary" }; return <Tag value={t.label} severity={t.severity} />; };
  const staffBody = (r) => (
    <div className="flex items-center gap-2">
      <span className="flex items-center justify-center h-8 w-8 rounded-full text-white text-xs font-bold shrink-0"
        style={{ background: r.present ? "linear-gradient(135deg,#2563eb,#1e40af)" : "#94a3b8" }}>{initials(r.name)}</span>
      <div className="min-w-0">
        <div className="font-medium truncate">{r.name}</div>
        <div className="text-xs text-gray-400 truncate">@{r.username}</div>
      </div>
    </div>
  );
  const workloadBody = (r) => (
    <div className="text-sm whitespace-nowrap">
      <span className="font-semibold">{r.visits}</span> <span className="text-gray-400">visits</span>
      <span className="mx-1 text-gray-300">·</span><span className="font-semibold">{pkr(r.total)}</span>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      {/* Header + day selector */}
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <i className="pi pi-building" style={{ color: "#2563eb", fontSize: "1.2rem" }} />
          <span className="text-xl font-bold">Hospital Overview</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Calendar value={date} onChange={(e) => setDate(e.value)} dateFormat="dd M yy" showButtonBar maxDate={new Date()} />
          <Button label="View" icon="pi pi-search" size="small" onClick={() => load(date)} />
        </div>
      </div>

      {!data ? (
        <div className="card p-6"><BrandedLoader label="Building hospital overview…" /></div>
      ) : (
        <>
          {/* KPI tiles — full width */}
          <div className="grid grid-cols-2 md:grid-cols-3 xl:grid-cols-6 gap-3">
            <Tile label="Staff Present" value={`${snap.presentCount}/${snap.staffTotal}`} tone="#16a34a" icon="pi pi-users" hint={`${presencePct}% on duty`} />
            <Tile label="Absent" value={snap.absentCount} tone="#ef4444" icon="pi pi-user-minus" />
            <Tile label="Visits" value={snap.visits} tone="#a855f7" icon="pi pi-ticket" />
            <Tile label="Revenue" value={pkr(snap.revenue)} tone="#2563eb" icon="pi pi-wallet" />
            <Tile label="Cash" value={pkr(snap.cash)} tone="#0891b2" icon="pi pi-money-bill" />
            <Tile label="Active OPDs" value={snap.activeOpds} tone="#f59e0b" icon="pi pi-building" />
          </div>

          {/* Row 1 — staff table (2/3) + attendance & quick actions (1/3), equal height */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-id-card" title="Staff Presence & Workload" hint={data.isToday ? "Today" : `As of ${data.date}`} />
              <div className="flex-1">
                <DataTable value={staff} size="small" stripedRows rowHover paginator={staff.length > 9} rows={9} emptyMessage="No staff found">
                  <Column header="Staff" body={staffBody} style={{ minWidth: "13rem" }} />
                  <Column header="Role" body={roleBody} />
                  <Column field="department" header="Department" body={(r) => r.department || "—"} />
                  <Column header="Status" body={statusBody} />
                  <Column header="Login" body={(r) => fmtTime(r.lastLogin)} />
                  <Column header="Active" body={(r) => r.firstActivity ? `${fmtTime(r.firstActivity)} – ${fmtTime(r.lastActivity)}` : "—"} />
                  <Column header="Workload" body={workloadBody} />
                </DataTable>
              </div>
              <p className="text-[11px] text-gray-400 mt-2">
                Presence is derived automatically — a member is <strong>Present</strong> if they logged in {data.isToday ? "today" : "that day"} or handled any collection.
              </p>
            </div>

            {/* Sidebar: donut on top, quick actions pinned to the bottom so the card fills evenly */}
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-chart-pie" title="Attendance" />
              <div className="relative mx-auto" style={{ height: 190, width: 190 }}>
                <Chart type="doughnut" data={presenceChart} options={presenceOpts} style={{ height: "100%" }} />
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="text-3xl font-extrabold" style={{ color: "#16a34a" }}>{presencePct}%</div>
                  <div className="text-xs text-gray-400">on duty</div>
                </div>
              </div>
              <div className="flex justify-center gap-4 mt-3 text-sm">
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#16a34a" }} /> Present {snap.presentCount}</span>
                <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-full" style={{ background: "#e5e7eb" }} /> Absent {snap.absentCount}</span>
              </div>

              {quickActions.length > 0 && (
                <div className="mt-auto pt-4">
                  <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Quick actions</div>
                  <div className="grid grid-cols-2 gap-2">
                    {quickActions.map((a) => (
                      <button key={a.label} onClick={() => navigate(a.path)}
                        className="flex items-center gap-2 rounded-lg p-2 text-left border transition-colors hover:bg-blue-50"
                        style={{ borderColor: "#e8eef7" }}>
                        <span className="flex items-center justify-center h-7 w-7 rounded-md shrink-0" style={{ background: tint(a.tone), color: a.tone }}>
                          <i className={a.icon} style={{ fontSize: "0.8rem" }} />
                        </span>
                        <span className="text-xs font-semibold leading-tight truncate">{a.label}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Row 2 — Revenue by OPD chart (2/3) + OPD breakdown table (1/3), same 2:1 split, equal height */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title="Revenue by OPD" hint={byOpd.length ? `${byOpd.length} OPDs` : ""} />
              <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
                {byOpd.length
                  ? <div style={{ height: Math.max(220, byOpd.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(byOpd)} options={barOptsH} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No OPD activity for this day.</div>}
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-list" title="OPD Breakdown" hint={snap.visits ? `${snap.visits} visits` : ""} />
              <div className="flex-1">
                <DataTable value={byOpd} size="small" stripedRows emptyMessage="No OPD activity for this day">
                  <Column field="name" header="OPD" />
                  <Column field="visits" header="Visits" style={{ width: "5rem" }} />
                  <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} />
                </DataTable>
              </div>
            </div>
          </div>
        </>
      )}
    </div>
  );
};
