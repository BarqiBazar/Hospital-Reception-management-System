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

/**
 * A KPI tile.
 *
 * EVERY TILE IS THE SAME HEIGHT, whether or not it has a hint. The hint used to render only when it
 * had text, so "Cash" and "Active OPDs" came out one line shorter than "Revenue (collected)" beside
 * them — and a grid row is as tall as its tallest child, so the rows sat ragged and the tiles with
 * hints read as "bigger". The line is reserved instead: `h-full` fills the grid cell, and an empty
 * hint keeps its space rather than collapsing it.
 */
export const Tile = ({ label, value, tone, icon, hint, onClick }) => (
  <div className={`card p-3 h-full flex items-center gap-3${onClick ? " cursor-pointer hover:shadow-md transition-shadow" : ""}`}
    onClick={onClick} role={onClick ? "button" : undefined}>
    <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0" style={{ background: tint(tone), color: tone }}>
      <i className={icon} />
    </span>
    <div className="min-w-0 flex-1">
      <div className="text-xs text-gray-500 truncate">{label}</div>
      <div className="text-lg font-bold leading-tight truncate">{value}</div>
      <div className="text-[11px] text-gray-400 truncate">{hint || " "}</div>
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

/** Consistent horizontal-bar chart for revenue breakdowns. Labels include the VISIT count so a free
 * desk (e.g. Emergency = Rs 0) is still clearly shown as having registrations, and the tooltip lists
 * both revenue and visits. Rows may carry `count` or `visits`. */
export const barDataH = (rows) => {
  const counts = rows.map((r) => (r.count ?? r.visits ?? null));
  return {
    labels: rows.map((r, i) => (counts[i] != null ? `${r.name}  (${counts[i]})` : r.name)),
    datasets: [{
      data: rows.map((r) => r.total), _counts: counts,
      borderRadius: 6, maxBarThickness: 30, minBarLength: 3,
      backgroundColor: rows.map((_, i) => PALETTE[i % PALETTE.length]),
    }],
  };
};
export const barOptsH = {
  indexAxis: "y", maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: { callbacks: { label: (c) => { const n = c.dataset._counts?.[c.dataIndex]; return `${pkr(c.raw)}${n != null ? ` · ${n} visit${n === 1 ? "" : "s"}` : ""}`; } } },
  },
  scales: { x: { beginAtZero: true, ticks: { callback: (v) => compact(v) }, grid: { color: "#eef2f7" } }, y: { grid: { display: false } } },
};

/** Horizontal bar plotting a plain COUNT (e.g. patient visits), not money — for breakdowns that answer
 * "how many", not "how much". */
export const barDataHCount = (rows) => ({
  labels: rows.map((r) => r.name),
  datasets: [{
    data: rows.map((r) => r.count ?? 0),
    borderRadius: 6, maxBarThickness: 30, minBarLength: 3,
    backgroundColor: rows.map((_, i) => PALETTE[i % PALETTE.length]),
  }],
});
export const barOptsHCount = {
  indexAxis: "y", maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: { callbacks: { label: (c) => ` ${c.raw} visit${c.raw === 1 ? "" : "s"}` } },
  },
  scales: { x: { beginAtZero: true, ticks: { precision: 0 }, grid: { color: "#eef2f7" } }, y: { grid: { display: false } } },
};

/** Trend line (e.g. revenue over the last N days) with a soft fill. */
export const lineData = (labels, values, color = "#2563eb") => ({
  labels,
  datasets: [{
    data: values, tension: 0.35, borderColor: color, borderWidth: 2.5,
    pointBackgroundColor: "#fff", pointBorderColor: color, pointBorderWidth: 2, pointRadius: 4, pointHoverRadius: 5,
    fill: true, backgroundColor: `${color}1f`,
  }],
});
export const lineOpts = {
  maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => pkr(c.raw) } } },
  scales: {
    x: { grid: { display: false }, ticks: { font: { size: 11 } } },
    y: { beginAtZero: true, ticks: { callback: (v) => compact(v), font: { size: 11 } }, grid: { color: "#eef2f7" } },
  },
};

/** Doughnut for a split (payment mix, presence, …). */
export const doughnutData = (labels, values, colors) => ({
  labels, datasets: [{ data: values, backgroundColor: colors, borderWidth: 0, hoverOffset: 4 }],
});
export const doughnutOpts = (money = true) => ({
  cutout: "68%", maintainAspectRatio: false,
  plugins: { legend: { display: false }, tooltip: { callbacks: { label: (c) => `${c.label}: ${money ? pkr(c.raw) : c.raw}` } } },
});

/** A small delta chip: ▲/▼ percentage vs a previous value. */
export const Delta = ({ current, previous, suffix = "vs yesterday" }) => {
  const prev = Number(previous) || 0;
  const cur = Number(current) || 0;
  if (!prev && !cur) return null;
  const pct = prev ? Math.round(((cur - prev) / prev) * 100) : (cur ? 100 : 0);
  const up = pct >= 0;
  return (
    <span className="inline-flex items-center gap-1 text-[11px] font-semibold" style={{ color: up ? "#16a34a" : "#ef4444" }}>
      <i className={`pi ${up ? "pi-arrow-up-right" : "pi-arrow-down-right"}`} style={{ fontSize: "0.6rem" }} />
      {Math.abs(pct)}% <span className="text-gray-400 font-normal">{suffix}</span>
    </span>
  );
};

/** Legend row for a doughnut split: colour dot + label + value + %. */
export const LegendRow = ({ color, label, value, total, money = true }) => {
  const pct = total ? Math.round((value / total) * 100) : 0;
  return (
    <div className="flex items-center gap-2 text-sm">
      <span className="h-2.5 w-2.5 rounded-full shrink-0" style={{ background: color }} />
      <span className="text-gray-600 flex-1 truncate">{label}</span>
      <span className="font-semibold tabular-nums">{money ? pkr(value) : value}</span>
      <span className="text-gray-400 text-xs w-9 text-right">{pct}%</span>
    </div>
  );
};
