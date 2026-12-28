import { useState, useEffect, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Calendar } from "primereact/calendar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Chart } from "primereact/chart";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { useStaffOverview } from "@/features/reports/hooks/useStaffOverview";
import { useFeeReport } from "@/features/reports/hooks/useFeeReport";
import { useLedger } from "@/features/reports/hooks/useLedger";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { useSettings } from "@/hooks/useSettings";
import { BrandedLoader } from "@/components";
import {
  pkr, compact, toISODate, tint, Tile, SectionHeader, barDataH, barOptsH,
  barDataHCount, barOptsHCount, lineData, lineOpts, doughnutData, doughnutOpts, LegendRow,
} from "./dashboardKit";

const fmtTime = (iso) => { if (!iso) return "—"; try { return new Date(iso).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }); } catch { return "—"; } };
const initials = (name) => (name || "?").split(/\s+/).slice(0, 2).map((w) => w[0]).join("").toUpperCase();

const ROLE_TAG = {
  admin: { label: "Med. Supt.", severity: "info" },
  accountant: { label: "Accountant", severity: "success" },
  receptionist: { label: "Receptionist", severity: "warning" },
};

/**
 * Medical Superintendent hospital command-centre. Full-width, left/right layout for big screens:
 * the staff activity & workload table on the left, quick actions on the right, and OPD graphs below.
 * Activity is derived from logins + collections — the system keeps no attendance register.
 *
 * `extended` (Super Admin) is a graphs-only view: the staff roster table is replaced by a per-user
 * workload bar chart, and the bottom row collapses to the Team & Roles mix.
 */
/** Same line, counting people: no currency in the tooltip or on the axis. */
const visitsOpts = {
  maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => ` ${c.raw} visit${c.raw === 1 ? "" : "s"}` } } },
  scales: {
    x: { grid: { display: false }, ticks: { font: { size: 11 } } },
    y: { beginAtZero: true, ticks: { font: { size: 11 } }, grid: { color: "#eef2f7" } },
  },
};

export const MSWorkspace = ({ quickActions = [], extended = false }) => {
  const navigate = useNavigate();
  const { getStaffOverview } = useStaffOverview();
  const { getFeeReport } = useFeeReport();
  const { getSummary } = useLedger();
  const [date, setDate] = useState(new Date());
  const [data, setData] = useState(null);
  const [day, setDay] = useState(null);     // selected day's fee totals (payment mix)
  const [trend, setTrend] = useState(null); // 7-day revenue/visits ending on the selected day
  const [dues, setDues] = useState({ totalOutstanding: 0, owingCount: 0 }); // employee cash owed

  // Whether the money tiles (Revenue/Cash/Digital/Health Card/Employee dues) appear at all — a Super
  // Admin/MS configuration choice (System Config → Dashboard Money Tiles), not a per-browser toggle:
  // this screen can be glanced at by whoever is nearby, and exact collection amounts aren't meant for
  // that. Off by default until explicitly turned on. See FinancialVisibilityPanel.jsx.
  const { settings } = useSettings();
  const showFinancials = !!settings?.showFinancialFigures;

  const load = async (d = date) => {
    setData(null); setDay(null); setTrend(null);
    const base = d || new Date();
    const iso = toISODate(base);
    const days = Array.from({ length: 7 }, (_, i) => { const x = new Date(base); x.setDate(base.getDate() - (6 - i)); return x; });
    const [overview, dayRep, ...daily] = await Promise.all([
      getStaffOverview(iso),
      getFeeReport(iso, iso).catch(() => null),
      ...days.map((x) => getFeeReport(toISODate(x), toISODate(x)).catch(() => null)),
    ]);
    setData(overview);
    setDay(dayRep || null);
    setTrend({
      labels: days.map((x) => x.toLocaleDateString("en-PK", { weekday: "short", day: "2-digit" })),
      revenue: daily.map((r) => r?.totals?.revenue || 0),
      visits: daily.map((r) => r?.totals?.visits || 0),
    });
  };
  const loadDues = async () => { const s = await getSummary(); setDues({ totalOutstanding: s?.totalOutstanding || 0, owingCount: s?.owingCount || 0 }); };
  useEffect(() => { load(new Date()); loadDues(); /* eslint-disable-next-line */ }, []);
  useLiveRefresh(["transactions", "expenses", "closings", "ledger"], () => { load(); loadDues(); });

  const snap = data?.snapshot || {};
  const staff = data?.staff || [];
  const money = day?.totals || { revenue: snap.revenue || 0, cash: snap.cash || 0, digital: 0, program: 0, visits: snap.visits || 0 };
  // Desk breakdown from the fee report's category-code grouping (accurate for every desk type,
  // including Laboratory — the staff-overview byOpd could mis-attribute lab to General).
  const byDesk = day?.byDesk || [];
  // Patient turnout by Union Council — "Not linked" (no UC on the patient's record) is kept visible
  // rather than filtered out, so the chart also shows adoption of the Tehsil/UC feature over time.
  const byUnionCouncil = day?.byUnionCouncil || [];
  const avg = money.visits ? money.revenue / money.visits : 0;

  // Super-Admin extras: staff collections + role distribution.
  const staffCollections = [...staff]
    .filter((s) => (s.total || 0) > 0 || (s.visits || 0) > 0)
    .sort((a, b) => (b.total || 0) - (a.total || 0))
    .map((s) => ({ name: s.name, total: s.total || 0, count: s.visits || 0 }));
  const roleCounts = staff.reduce((m, s) => { m[s.role] = (m[s.role] || 0) + 1; return m; }, {});
  const ROLE_COLORS = ["#2563eb", "#16a34a", "#f59e0b", "#a855f7"];


  // "Active" / "No activity", NOT "Present" / "Absent". The system records no attendance: this flag
  // only says whether the account signed in or handled a collection. Labelling that as Absent marked
  // staff who were on duty at a shared desk, or on leave, as though they had not turned up.
  const statusBody = (r) => r.present
    ? <Tag value="Active today" severity="success" icon="pi pi-check-circle" />
    : <Tag value="No activity" severity="secondary" icon="pi pi-minus-circle" />;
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
          <div className="grid grid-cols-2 md:grid-cols-4 xl:grid-cols-4 gap-3 auto-rows-fr">
            <Tile label="Staff Accounts" value={`${snap.staffTotal}`} tone="#16a34a" icon="pi pi-users" hint="users who can sign in" />
            <Tile label="Visits" value={money.visits} tone="#a855f7" icon="pi pi-ticket" hint={`${snap.activeOpds} active OPDs`} />
            {showFinancials && (
              <>
                <Tile label="Revenue (collected)" value={pkr(money.revenue)} tone="#2563eb" icon="pi pi-wallet" hint={`Avg ${pkr(avg)}/visit`} />
                <Tile label="Cash" value={pkr(money.cash)} tone="#0891b2" icon="pi pi-money-bill" />
                <Tile label="Digital / Bank" value={pkr(money.digital)} tone="#06b6d4" icon="pi pi-credit-card" />
                <Tile label="Health Card" value={pkr(money.program)} tone="#f59e0b" icon="pi pi-id-card" hint="program-paid" />
                <Tile label="Employee dues" value={pkr(dues.totalOutstanding)} tone="#dc2626" icon="pi pi-book" hint={dues.owingCount ? `${dues.owingCount} owing · view ledger` : "all clear"} onClick={() => navigate("/ledger")} />
              </>
            )}
            <Tile label="Active OPDs" value={snap.activeOpds} tone="#0ea5e9" icon="pi pi-building" />
          </div>

          {/* Row 1 — staff table (2/3) + quick actions (1/3), equal height */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader
                icon={extended ? "pi pi-chart-bar" : "pi pi-id-card"}
                title="Staff Activity & Workload"
                hint={data.isToday ? "Today" : `As of ${data.date}`}
              />
              {extended ? (
                /* Super Admin: graphs only — the roster is shown as a workload bar (visits · revenue per user). */
                <div className="flex-1 flex items-center" style={{ minHeight: 260 }}>
                  {staffCollections.length
                    ? <div style={{ height: Math.max(240, staffCollections.length * 42), width: "100%" }}><Chart type="bar" data={barDataH(staffCollections)} options={barOptsH} style={{ height: "100%" }} /></div>
                    : <div className="w-full text-center text-gray-400 text-sm">No staff collections recorded for this day.</div>}
                </div>
              ) : (
                <>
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
                    Activity is derived from the system's own records — an account shows as <strong>Active</strong> if it
                    signed in {data.isToday ? "today" : "that day"} or handled a collection. This is not an attendance register.
                  </p>
                </>
              )}
            </div>

            {/* Sidebar: quick actions */}
            <div className="card p-4 xl:col-span-1 flex flex-col">
              {/* No attendance panel. The system records no attendance — the doughnut was inferred from
                  who had signed in today, which is not the same thing as who is on duty, and reading it
                  as an attendance figure would have been wrong on any day a desk shared a login or a
                  shift started late. Staff numbers live in User Management. */}
              <SectionHeader icon="pi pi-bolt" title="Quick actions" />

              {quickActions.length > 0 && (
                <div className="mt-auto pt-4">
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

          {/* Row 2 — Revenue by OPD desk (2/3) + desk breakdown table (1/3) */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title="Revenue by OPD Desk" hint={byDesk.length ? `${byDesk.length} desks · ${pkr(byDesk.reduce((s, d) => s + (d.total || 0), 0))}` : ""} />
              <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
                {byDesk.length
                  ? <div style={{ height: Math.max(220, byDesk.length * 46), width: "100%" }}><Chart type="bar" data={barDataH(byDesk)} options={barOptsH} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No OPD activity for this day.</div>}
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-list" title="Desk Breakdown" hint={money.visits ? `${money.visits} visits` : ""} />
              <div className="flex-1">
                <DataTable value={byDesk} size="small" stripedRows emptyMessage="No OPD activity for this day">
                  <Column field="name" header="OPD Desk" />
                  <Column field="count" header="Visits" style={{ width: "5rem" }} />
                  <Column header="Total" body={(r) => <span className="font-semibold">{pkr(r.total)}</span>} />
                </DataTable>
              </div>
            </div>
          </div>

          {/* Row 2.5 — Patient turnout by Union Council: how many patients visited from each UC (a
              COUNT breakdown, unlike the money-based charts above/below it) + a small table alongside. */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-map-marker" title="Patient Visits by Union Council"
                hint={byUnionCouncil.length ? `${byUnionCouncil.reduce((s, r) => s + (r.count || 0), 0)} visits` : ""} />
              <div className="flex-1 flex items-center" style={{ minHeight: 240 }}>
                {byUnionCouncil.length
                  ? <div style={{ height: Math.max(220, byUnionCouncil.length * 46), width: "100%" }}><Chart type="bar" data={barDataHCount(byUnionCouncil)} options={barOptsHCount} style={{ height: "100%" }} /></div>
                  : <div className="w-full text-center text-gray-400 text-sm">No visits for this day.</div>}
              </div>
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-list" title="Union Council Breakdown" hint={byUnionCouncil.length ? `${byUnionCouncil.length} UCs` : ""} />
              <div className="flex-1">
                <DataTable value={byUnionCouncil} size="small" stripedRows emptyMessage="No visits for this day">
                  <Column field="name" header="Union Council" />
                  <Column field="count" header="Visits" style={{ width: "5rem" }} />
                </DataTable>
              </div>
            </div>
          </div>

          {/* Row 3 — 7-day trends: money and people side by side, then the payment mix.
              Two charts rather than two y-axes on one: revenue and visits are different scales, and a
              dual axis makes their crossings look like events when they are an artifact of the scales. */}
          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-2 flex flex-col">
              <SectionHeader icon="pi pi-chart-line" title="Revenue — last 7 days"
                hint={trend ? `${compact(trend.revenue.reduce((a, b) => a + b, 0))} total` : ""} />
              <div className="flex-1" style={{ minHeight: 220 }}>
                {trend && <Chart type="line" data={lineData(trend.labels, trend.revenue)} options={lineOpts} style={{ height: "100%" }} />}
              </div>
              {trend && (
                <div className="flex justify-between text-[11px] text-gray-400 mt-2">
                  <span>Peak {pkr(Math.max(...trend.revenue))}</span>
                  <span>{trend.visits.reduce((a, b) => a + b, 0)} visits over 7 days</span>
                </div>
              )}
            </div>
            <div className="card p-4 xl:col-span-1 flex flex-col">
              {/* PATIENT ARRIVALS — the same seven days, counting people. The series is already loaded
                  for the revenue chart, so this asks a second question of data that is already here. */}
              <SectionHeader icon="pi pi-users" title="Arrivals — last 7 days"
                hint={trend ? `${trend.visits.reduce((a, b) => a + b, 0)} visits` : ""} />
              <div className="flex-1" style={{ minHeight: 220 }}>
                {trend && <Chart type="line" data={lineData(trend.labels, trend.visits, "#7c3aed")} options={visitsOpts} style={{ height: "100%" }} />}
              </div>
              {trend && (
                <div className="flex justify-between text-[11px] text-gray-400 mt-2">
                  <span>Peak {Math.max(...trend.visits)} visits</span>
                  <span>{Math.round((trend.visits.reduce((a, b) => a + b, 0) / 7) * 10) / 10} per day</span>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-3 gap-4 items-stretch">
            <div className="card p-4 xl:col-span-1 flex flex-col">
              <SectionHeader icon="pi pi-chart-pie" title="Payment mix" hint={data.isToday ? "today" : data.date} />
              <div className="relative mx-auto" style={{ height: 170, width: 170 }}>
                <Chart type="doughnut" data={doughnutData(["Cash", "Digital", "Health Card"], [money.cash, money.digital, money.program], ["#2563eb", "#06b6d4", "#f59e0b"])} options={doughnutOpts(true)} style={{ height: "100%" }} />
                <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                  <div className="text-lg font-extrabold">{pkr(money.revenue)}</div>
                  <div className="text-[11px] text-gray-400">collected</div>
                </div>
              </div>
              <div className="space-y-1.5 mt-3">
                <LegendRow color="#2563eb" label="Cash" value={money.cash} total={money.revenue + money.program} />
                <LegendRow color="#06b6d4" label="Digital / Bank" value={money.digital} total={money.revenue + money.program} />
                <LegendRow color="#f59e0b" label="Health Card" value={money.program} total={money.revenue + money.program} />
              </div>
            </div>
          </div>

          {/* Row 4 (Super Admin only) — team & role mix (staff workload now lives in Row 1 as a graph) */}
          {extended && (
            <div className="card p-4 flex flex-col md:flex-row md:items-center gap-6">
              <div className="flex-shrink-0">
                <SectionHeader icon="pi pi-id-card" title="Team & Roles" hint={`${staff.length} accounts`} />
                <div className="relative mx-auto" style={{ height: 170, width: 170 }}>
                  <Chart type="doughnut" data={doughnutData(Object.keys(roleCounts).map((r) => ROLE_TAG[r]?.label || r), Object.values(roleCounts), ROLE_COLORS)} options={doughnutOpts(false)} style={{ height: "100%" }} />
                  <div className="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
                    <div className="text-2xl font-extrabold">{staff.length}</div>
                    <div className="text-[11px] text-gray-400">accounts</div>
                  </div>
                </div>
              </div>
              <div className="flex-1 min-w-0">
                <div className="space-y-1.5">
                  {Object.entries(roleCounts).map(([r, c], i) => (
                    <LegendRow key={r} color={ROLE_COLORS[i % ROLE_COLORS.length]} label={ROLE_TAG[r]?.label || r} value={c} total={staff.length} money={false} />
                  ))}
                </div>
                <button onClick={() => navigate("/staff")} className="mt-3 text-xs font-semibold text-blue-600 hover:underline text-left">
                  Manage users &amp; permissions →
                </button>
              </div>
            </div>
          )}
        </>
      )}
    </div>
  );
};
