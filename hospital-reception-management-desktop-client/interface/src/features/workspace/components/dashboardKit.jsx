import { useNavigate } from "react-router-dom";

/**
 * Shared dashboard building blocks — used by every role home (Receptionist / Accountant / Super Admin /
 * MS) and the Revenue Dashboard so they all share one consistent look: full-width, icon KPI tiles,
 * section headers, quick-action cards, and a 2:1 equal-height grid rhythm.
 */

export const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);
export const compact = (n) => { const v = Number(n) || 0; return v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `${v}`; };
export const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
export const tint = (hex) => `${hex}1a`;
export const PALETTE = ["#2563eb", "#06b6d4", "#f59e0b", "#a855f7", "#16a34a", "#ef4444", "#0ea5e9"];

export const Tile = ({ label, value, tone, icon, hint }) => (
  <div className="card p-3 flex items-center gap-3">
    <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0" style={{ background: tint(tone), color: tone }}>
      <i className={icon} />
    </span>
    <div className="min-w-0">
      <div className="text-xs text-gray-500 truncate">{label}</div>
      <div className="text-lg font-bold leading-tight truncate">{value}</div>
      {hint ? <div className="text-[11px] text-gray-400 truncate">{hint}</div> : null}
    </div>
  </div>
);

export const SectionHeader = ({ icon, title, hint }) => (
  <div className="flex items-center gap-2 mb-3">
    <i className={icon} style={{ color: "#2563eb" }} />
    <span className="font-semibold">{title}</span>
    {hint ? <span className="text-xs text-gray-400 ml-auto">{hint}</span> : null}
  </div>
);

/** Full-width row of primary action cards (icon chip + label + subtitle, hover lift). */
export const QuickActions = ({ actions = [] }) => {
  const navigate = useNavigate();
  if (!actions.length) return null;
  return (
    <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
      {actions.map((a) => (
        <button key={a.label} onClick={() => navigate(a.path)}
          className="card p-4 flex items-start gap-3 text-left transition-all hover:-translate-y-0.5"
          onMouseEnter={(e) => (e.currentTarget.style.boxShadow = "var(--hms-card-shadow-hover)")}
          onMouseLeave={(e) => (e.currentTarget.style.boxShadow = "")}>
          <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: tint(a.tone), color: a.tone }}>
            <i className={a.icon} style={{ fontSize: "1.15rem" }} />
          </span>
          <div className="min-w-0">
            <div className="font-semibold leading-tight">{a.label}</div>
            <div className="text-xs text-gray-500 mt-0.5">{a.sub}</div>
          </div>
          <i className="pi pi-arrow-right ml-auto text-gray-300 mt-1" style={{ fontSize: "0.8rem" }} />
        </button>
      ))}
    </div>
  );
};

/** Consistent horizontal-bar chart config for revenue-style breakdowns. */
export const barDataH = (rows) => ({
  labels: rows.map((r) => r.name),
  datasets: [{ data: rows.map((r) => r.total), borderRadius: 6, maxBarThickness: 30, backgroundColor: rows.map((_, i) => PALETTE[i % PALETTE.length]) }],
});
export const barOptsH = {
  indexAxis: "y", maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => pkr(c.raw) } } },
  scales: { x: { beginAtZero: true, ticks: { callback: (v) => compact(v) }, grid: { color: "#eef2f7" } }, y: { grid: { display: false } } },
};
