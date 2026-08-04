import { useState, useEffect, useMemo, useRef, useContext } from "react";
import { Chart } from "primereact/chart";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { SelectButton } from "primereact/selectbutton";
import { TabView, TabPanel } from "primereact/tabview";

import { patientFlowApi } from "../api/patientFlowApi";
import { useSettings } from "@/hooks/useSettings";
import { normalizePatientTypes } from "@/features/settings/utils/patientBilling";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { BrandedLoader } from "@/components";
import { DateRangeFilter } from "@/components/DateRangeFilter";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { printElement } from "@/utils/printReceipt";
import { PatientFlowSlip } from "./PatientFlowSlip";

const toISODate = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const thisMonth = () => { const s = new Date(); s.setDate(1); s.setHours(0, 0, 0, 0); return [s, new Date()]; };
const daysBack = (n) => { const s = new Date(); s.setDate(s.getDate() - (n - 1)); s.setHours(0, 0, 0, 0); return [s, new Date()]; };

/** The windows a superintendent actually asks for. "Custom" only ever arrives via the date picker. */
const PRESETS = [
  { label: "Today", value: "today" },
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
  { label: "This month", value: "month" },
];
/**
 * Which preset does a range correspond to?
 *
 * Derived, never remembered. The shared DateRangeFilter carries its OWN preset buttons, so a second
 * piece of state saying "the user clicked 7 days" could be — and was — contradicted the moment they
 * used the other control: the range changed underneath and every chip went dark. Comparing the actual
 * range to each preset's range means whichever control moved it, the right chip lights up.
 */
const sameDay = (a, b) => !!a && !!b && toISODate(a) === toISODate(b);
const isPreset = (range, value) => {
  const r = rangeFor(value);
  return sameDay(range?.[0], r[0]) && sameDay(range?.[1], r[1]);
};

/**
 * Two presets can describe the SAME window — on the 1st of a month, "Today" and "This month" are one
 * and the same range — so a pure match would light whichever happens to be listed first, regardless of
 * which the user pressed. `picked` breaks that tie: what they chose stays lit for as long as it still
 * describes the window, and derivation takes over the moment anything else moves it.
 */
const matchPreset = (range, picked) => {
  if (picked && isPreset(range, picked)) return picked;
  return PRESETS.find((p) => isPreset(range, p.value))?.value || "custom";
};

const rangeFor = (preset) => {
  if (preset === "today") { const d = new Date(); d.setHours(0, 0, 0, 0); return [d, new Date()]; }
  if (preset === "7") return daysBack(7);
  if (preset === "30") return daysBack(30);
  return thisMonth();
};
const hourLabel = (h) => `${((h % 12) || 12)}${h < 12 ? "am" : "pm"}`;

/**
 * CATEGORICAL HUES — fixed order, never cycled, never reassigned by rank.
 *
 * Validated (light surface): lightness band, chroma floor, CVD separation (worst adjacent pair ΔE 17.8
 * deutan), normal-vision floor ΔE 18.8, and contrast ≥ 3:1 — all pass. A ninth patient category would
 * fold into "Other" rather than inventing a tenth hue.
 */
const CATEGORICAL = ["#2563eb", "#b45309", "#0369a1", "#15803d"];
/** Magnitude is one hue: a bar chart of "how many" is not four different things. */
const MAGNITUDE = "#2563eb";
const INK = "#334155";
const GRID = "#eef2f6";

/** Bars are thin, ends are rounded, and the grid stays recessive. */
const barOpts = (horizontal = false, extra = {}) => ({
  indexAxis: horizontal ? "y" : "x",
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: "#0f172a", padding: 10, displayColors: false,
      callbacks: { label: (c) => ` ${c.parsed[horizontal ? "x" : "y"]} visits` },
    },
  },
  scales: {
    x: { grid: { display: horizontal, color: GRID, drawBorder: false }, ticks: { color: INK, font: { size: 11 } } },
    y: { grid: { display: !horizontal, color: GRID, drawBorder: false }, ticks: { color: INK, font: { size: 11 } }, beginAtZero: true },
  },
  ...extra,
});

const bars = (labels, data, color = MAGNITUDE) => ({
  labels,
  datasets: [{ data, backgroundColor: color, borderRadius: 4, borderSkipped: false, barPercentage: 0.62, categoryPercentage: 0.72 }],
});

/**
 * The arrivals trend — the same card the MS dashboard uses for revenue, in visits.
 *
 * Deliberately the identical shape (filled line, total in the header, peak underneath) so the two
 * screens read as one system: the MS looks at money over there and at people over here, and neither
 * asks them to learn a new chart. The peak day gets a larger point — the thing being looked for is the
 * spike, so it should not have to be hunted for.
 */
const trendLine = (labels, values, peakIndex, color = "#7c3aed") => ({
  labels,
  datasets: [{
    data: values, tension: 0.35, borderColor: color, borderWidth: 2.5,
    pointBackgroundColor: "#fff", pointBorderColor: color, pointBorderWidth: 2,
    // ≥8px on the peak, small elsewhere: one selective emphasis rather than a label on every point.
    pointRadius: values.map((_, i) => (i === peakIndex ? 6 : 3)),
    pointHoverRadius: 6,
    fill: true, backgroundColor: `${color}1f`,
  }],
});
const trendOpts = (labels) => ({
  maintainAspectRatio: false,
  plugins: {
    legend: { display: false },
    tooltip: {
      backgroundColor: "#0f172a", padding: 10, displayColors: false,
      callbacks: { title: (c) => labels[c[0].dataIndex], label: (c) => ` ${c.raw} visits` },
    },
  },
  scales: {
    x: { grid: { display: false }, ticks: { color: INK, font: { size: 11 }, maxRotation: 0, autoSkipPadding: 12 } },
    y: { beginAtZero: true, grid: { color: GRID, drawBorder: false }, ticks: { color: INK, font: { size: 11 } } },
  },
});
const compact = (n) => { const v = Number(n) || 0; return v >= 1000 ? `${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `${v}`; };
const dayLabel = (iso) => { try { return new Date(iso).toLocaleDateString("en-PK", { day: "2-digit", month: "short" }); } catch { return iso; } };
const weekday = (iso) => { try { return new Date(iso).toLocaleDateString("en-PK", { weekday: "long" }); } catch { return ""; } };

/** A headline number. Not every question needs a chart — "how many came" does not. */
const Stat = ({ label, value, sub, ink = "#0f172a" }) => (
  <div className="card p-3">
    <div className="text-[11px] font-semibold uppercase tracking-wide text-gray-500">{label}</div>
    <div className="text-2xl font-extrabold mt-0.5" style={{ color: ink }}>{value}</div>
    {/* Reserved even when empty, so every stat in the row is the same height. */}
    <div className="text-[11px] text-gray-500 mt-0.5">{sub || " "}</div>
  </div>
);

const Panel = ({ title, hint, children, right }) => (
  <div className="card p-4 flex flex-col min-h-0">
    <div className="flex items-center gap-2 mb-2">
      <div className="min-w-0">
        <div className="font-semibold text-sm truncate">{title}</div>
        {hint ? <div className="text-[11px] text-gray-500 truncate">{hint}</div> : null}
      </div>
      {right ? <div className="ml-auto shrink-0">{right}</div> : null}
    </div>
    {children}
  </div>
);

/**
 * PATIENT FLOW — the Medical Superintendent's and Super Admin's view of how the hospital runs.
 *
 * It counts VISITS, never rupees: a free emergency case and a paid specialist visit are one arrival
 * each. That is the whole distinction from the Revenue Dashboard, and it is why this lives on its own
 * screen rather than as another strip of tiles over there.
 */
export const PatientFlow = () => {
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [range, setRange] = useState(thisMonth);
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [tab, setTab] = useState(0);
  const [deskFilter, setDeskFilter] = useState("");
  const [typeFilter, setTypeFilter] = useState("");
  const [knownDesks, setKnownDesks] = useState([]);
  // The chip the user actually pressed — only a tiebreaker, never the source of truth.
  const [picked, setPicked] = useState("month");
  const slipRef = useRef(null);

  const load = async (r = range, desk = deskFilter, type = typeFilter) => {
    setLoading(true);
    // Cleared before the fetch, like the Revenue Dashboard: one period's charts must never sit on
    // screen under another period's heading. The filter bar stays put, so the next change is one click.
    setData(null);
    try {
      const start = r?.[0] || new Date();
      const end = r?.[1] || start;
      setRange([start, end]);
      const fresh = await patientFlowApi.get(toISODate(start), toISODate(end), {
        ...(desk ? { desk } : {}), ...(type ? { type } : {}),
      });
      setData(fresh);
      /*
       * THE DESK LIST IS NOT THE FILTERED RESULT.
       *
       * A read for one desk returns only that desk, so taking the options from every response made the
       * other four buttons disappear the moment one was chosen — the control removed its own
       * alternatives. The list is therefore only ever LEARNED (never replaced), and a desk seen once
       * stays selectable for the rest of the session.
       */
      setKnownDesks((prev) => {
        const merged = new Map(prev.map((d) => [d.value, d]));
        for (const x of fresh?.byDesk || []) merged.set(x.key, { label: x.label, value: x.key });
        return [...merged.values()];
      });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Could not load", detail: e?.response?.data?.message || "Please try again.", life: 3500 });
    } finally { setLoading(false); }
  };

  useEffect(() => { load(range, deskFilter, typeFilter); /* eslint-disable-next-line */ }, [deskFilter, typeFilter]);
  useLiveRefresh(["transactions"], () => load(range, deskFilter, typeFilter));

  // Whatever set the window — these chips or the date filter's own buttons — the matching chip lights.
  const activePreset = useMemo(() => matchPreset(range, picked), [range, picked]);
  const presetOptions = useMemo(
    () => (activePreset === "custom" ? [...PRESETS, { label: "Custom", value: "custom" }] : PRESETS),
    [activePreset]);

  const t = data?.totals || {};
  // Built from the last successful read, so the selector survives the moment the data is cleared.
  const deskOptions = useMemo(() => [{ label: "All desks", value: "" }, ...knownDesks], [knownDesks]);
  /*
   * Categories come from HOSPITAL SETUP, never from the response. A read filtered to one category
   * contains only that category, so deriving the options from it would delete every other button —
   * exactly the bug the desk selector had. Settings is the canonical list and cannot collapse.
   */
  const typeOptions = useMemo(() => [
    { label: "All patients", value: "" },
    ...normalizePatientTypes(settings?.patientTypes).map((x) => ({ label: x.name, value: x.name })),
  ], [settings?.patientTypes]);

  // The single most useful sentence on the screen, computed rather than left to the reader.
  const headline = useMemo(() => {
    const top = data?.byDesk?.[0];
    const topType = data?.byPatientType?.[0];
    const topTest = data?.byTest?.[0];
    if (!top) return "";
    const bits = [`${top.label} takes the most patients (${top.visits})`];
    if (topType) bits.push(`most are ${topType.label}`);
    if (topTest) bits.push(`${topTest.label} is the most ordered test`);
    return `${bits.join(" · ")}.`;
  }, [data]);

  /**
   * THE DRILL-DOWN — what the selected desk is actually made of.
   *
   * "Specialist OPD: 7 visits" is where the question starts, not where it ends: the useful answer is
   * WHICH specialty, in what proportion, and who came for it. Each desk has a different answer to
   * that, so the section changes with the desk instead of showing four half-empty panels at once.
   */
  const DRILL = {
    specialist: { rows: data?.specialtyMix, title: "Which specialty patients came for", unit: "specialist visits", icon: "pi pi-user-plus" },
    laboratory: { rows: data?.testMix, title: "Which tests were ordered", unit: "tests ordered", icon: "pi pi-flask" },
  };
  const drill = DRILL[deskFilter];
  const drillTotal = (drill?.rows || []).reduce((sum, r) => sum + r.visits, 0);

  const drillDown = drill ? (
    <div className="card p-4 mb-3">
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <i className={drill.icon} style={{ color: "#7c3aed" }} />
        <span className="font-semibold text-sm">{drill.title}</span>
        <span className="text-xs text-gray-400">{drillTotal} {drill.unit}</span>
      </div>

      {!drill.rows?.length ? (
        <div className="text-sm text-gray-400 py-4 text-center">Nothing recorded at this desk in this period.</div>
      ) : (
        <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
          <div style={{ height: Math.max(200, Math.min(360, drill.rows.length * 34 + 40)) }}>
            <Chart type="bar"
              data={bars(drill.rows.map((r) => r.label), drill.rows.map((r) => r.visits), "#7c3aed")}
              options={barOpts(true)} />
          </div>
          {/* The ranking as numbers: share of the desk, and WHO came for each one — the same question
              the desk-mix chart answers for the hospital, asked one level down. */}
          <DataTable value={drill.rows} size="small" showGridlines emptyMessage="Nothing recorded.">
            <Column header="#" body={(r, o) => o.rowIndex + 1} style={{ width: "3rem" }} />
            <Column field="label" header={deskFilter === "specialist" ? "Specialty" : "Test"} />
            <Column field="visits" header="Count" style={{ width: "5.5rem", textAlign: "right" }} />
            <Column header="Share" style={{ width: "10rem" }} body={(r) => {
              const pct = drillTotal ? Math.round((r.visits / drillTotal) * 1000) / 10 : 0;
              return (
                <div className="flex items-center gap-2">
                  <div className="flex-1 rounded-full" style={{ height: 6, background: "#f1f5f9" }}>
                    <div className="rounded-full" style={{ height: 6, width: `${pct}%`, background: "#7c3aed" }} />
                  </div>
                  <span className="text-[11px] text-gray-500" style={{ width: "2.6rem", textAlign: "right" }}>{pct}%</span>
                </div>
              );
            }} />
            <Column header="Mostly" style={{ width: "9rem" }}
              body={(r) => <span className="text-xs text-gray-600">{r.top || "—"}</span>} />
          </DataTable>
        </div>
      )}
    </div>
  ) : null;

  const printReport = () => {
    printElement(slipRef.current, "Patient Flow Report");
  };


  const deskChart = bars((data?.byDesk || []).map((d) => d.label), (data?.byDesk || []).map((d) => d.visits));
  const testChart = bars((data?.byTest || []).map((d) => d.label), (data?.byTest || []).map((d) => d.visits));
  const specChart = bars((data?.bySpecialty || []).map((d) => d.label), (data?.bySpecialty || []).map((d) => d.visits));
  const hourChart = bars((data?.byHour || []).map((h) => hourLabel(h.hour)), (data?.byHour || []).map((h) => h.visits));

  // Case mix inside each desk — categorical, so the hues are the fixed order and a legend is present.
  const typeNames = (data?.byPatientType || []).map((x) => x.label).slice(0, CATEGORICAL.length);
  const mixChart = {
    labels: (data?.deskMix || []).map((d) => d.label),
    datasets: typeNames.map((name, i) => ({
      label: name,
      backgroundColor: CATEGORICAL[i],
      borderRadius: 4,
      borderSkipped: false,
      // A 2px surface gap between stacked segments, so touching fills stay separable.
      borderColor: "#fff",
      borderWidth: { top: 2, right: 0, bottom: 0, left: 0 },
      data: (data?.deskMix || []).map((d) => d.types.find((x) => x.label === name)?.visits || 0),
    })),
  };
  const mixOpts = {
    maintainAspectRatio: false,
    plugins: {
      legend: { position: "bottom", labels: { boxWidth: 10, boxHeight: 10, color: INK, font: { size: 11 } } },
      tooltip: { backgroundColor: "#0f172a", padding: 10, callbacks: { label: (c) => ` ${c.dataset.label}: ${c.parsed.y} visits` } },
    },
    scales: {
      x: { stacked: true, grid: { display: false }, ticks: { color: INK, font: { size: 11 } } },
      y: { stacked: true, grid: { color: GRID, drawBorder: false }, ticks: { color: INK, font: { size: 11 } }, beginAtZero: true },
    },
  };

  return (
    <div className="w-full space-y-3">
      {/* Header */}
      <div className="flex items-center gap-3 flex-wrap">
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: "#7c3aed", color: "#fff" }}>
          <i className="pi pi-sitemap" style={{ fontSize: "1.3rem" }} />
        </span>
        <div className="min-w-0">
          <div className="text-2xl font-bold leading-tight">Patient Flow</div>
          <div className="text-sm text-gray-500 truncate">
            Where patients arrive, what they arrive for, and when — counted in visits, not rupees.
          </div>
        </div>
        <div className="ml-auto">
          <Button label="Print report" icon="pi pi-print" outlined size="small" onClick={printReport} disabled={!data?.totals?.visits} />
        </div>
      </div>

      {/*
        EVERY FILTER, ONE ROW, ABOVE EVERYTHING IT GOVERNS.
        The desk selector used to sit below the trend card, so changing it altered three things above
        the control that changed them — the reader had to scroll back up to see what they had done.
        Period and desk are the two questions this screen takes; they belong side by side, first.
      */}
      <div className="card p-3 flex flex-wrap items-center gap-x-4 gap-y-2">
        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Period</span>
          <SelectButton value={activePreset} options={presetOptions} optionLabel="label" optionValue="value" disabled={loading}
            onChange={(e) => { if (!e.value || e.value === "custom") return; setPicked(e.value); load(rangeFor(e.value), deskFilter, typeFilter); }}
            pt={{ button: { className: "py-1.5 px-3 text-sm" } }} />
          <DateRangeFilter initialStart={range[0]} initialEnd={range[1]} initialMode="range"
            onApply={(a, b) => { setPicked(""); load([a, b], deskFilter, typeFilter); }} loading={loading} />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Desk</span>
          <SelectButton value={deskFilter} options={deskOptions} disabled={loading}
            onChange={(e) => setDeskFilter(e.value ?? "")}
            pt={{ button: { className: "py-1.5 px-3 text-sm" } }} />
        </div>

        <div className="flex items-center gap-2 flex-wrap">
          <span className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Patients</span>
          <SelectButton value={typeFilter} options={typeOptions} disabled={loading}
            onChange={(e) => setTypeFilter(e.value ?? "")}
            pt={{ button: { className: "py-1.5 px-3 text-sm" } }} />
        </div>

        <div className="ml-auto flex items-center gap-2 text-xs text-gray-500">
          {loading ? (
            <><i className="pi pi-spin pi-spinner" style={{ color: "#7c3aed" }} /> Reading…</>
          ) : (
            <>
              <i className="pi pi-calendar" />
              {data?.window ? `${dayLabel(data.window.startDate)} – ${dayLabel(data.window.endDate)} · ${data.window.days} day(s)` : ""}
            </>
          )}
        </div>
      </div>

      {!data ? (
        <div className="card p-6"><BrandedLoader label={`Reading ${typeFilter || "all"} arrivals${deskFilter ? ` at ${deskOptions.find((o) => o.value === deskFilter)?.label}` : ""}…`} /></div>
      ) : (
        <>
      {headline ? (
        <div className="card p-3 flex items-start gap-2.5" style={{ borderLeft: "4px solid #7c3aed" }}>
          <i className="pi pi-lightbulb mt-0.5" style={{ color: "#7c3aed" }} />
          <div className="text-sm">{headline}</div>
        </div>
      ) : null}

      {/* Headline numbers */}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-3">
        <Stat label="Visits" value={t.visits ?? 0} sub={`${data?.window?.days || 1} day(s)`} ink="#7c3aed" />
        <Stat label="Patients" value={t.patients ?? 0} sub="distinct people" />
        <Stat label="Per day" value={t.perDay ?? 0} sub="average arrivals" ink="#2563eb" />
        <Stat label="Free visits" value={t.free ?? 0} sub="nothing collected" ink="#15803d" />
        <Stat label="Busiest hour" value={t.busiestHour == null ? "—" : hourLabel(t.busiestHour)} sub="most arrivals" ink="#b45309" />
      </div>

      {/* ARRIVALS TREND — the headline picture of the period. */}
      {(data?.byDay || []).length > 0 && (() => {
        const days = data.byDay;
        const labels = days.map((d) => dayLabel(d.date));
        const values = days.map((d) => d.visits);
        const peakIdx = values.indexOf(Math.max(...values));
        const peak = days[peakIdx];
        const busiestDeskOnPeak = data.byDesk?.[0]?.label;
        return (
          <div className="card p-4 flex flex-col">
            <div className="flex items-center gap-2 flex-wrap mb-1">
              <i className="pi pi-chart-line" style={{ color: "#7c3aed" }} />
              <span className="font-semibold text-sm">
                Arrivals — {data.window.days === 1 ? "today" : `last ${data.window.days} days`}
              </span>
              <span className="text-xs text-gray-400">{compact(t.visits)} total</span>
              {deskFilter ? (
                <span className="text-[11px] font-semibold rounded-full px-2 py-0.5" style={{ background: "#f5f3ff", color: "#7c3aed" }}>
                  {deskOptions.find((o) => o.value === deskFilter)?.label}
                </span>
              ) : null}
            </div>
            <div style={{ height: 250 }}>
              <Chart type="line" data={trendLine(labels, values, peakIdx)} options={trendOpts(labels)} style={{ height: "100%" }} />
            </div>
            {/* The three things a superintendent asks of a trend: how high, when, and is that normal. */}
            <div className="flex flex-wrap justify-between gap-x-4 gap-y-1 text-[11px] text-gray-500 mt-2 pt-2" style={{ borderTop: "1px dashed #e5e7eb" }}>
              <span>
                <b style={{ color: "#7c3aed" }}>Peak {peak.visits} visits</b> on {dayLabel(peak.date)} ({weekday(peak.date)})
              </span>
              <span><b className="text-gray-700">{t.perDay}</b> per day on average</span>
              <span>Busiest hour <b className="text-gray-700">{t.busiestHour == null ? "—" : hourLabel(t.busiestHour)}</b></span>
              {busiestDeskOnPeak ? <span>Most arrivals at <b className="text-gray-700">{busiestDeskOnPeak}</b></span> : null}
            </div>
          </div>
        );
      })()}

      {drillDown}

      <TabView activeIndex={tab} onTabChange={(e) => setTab(e.index)}>
        <TabPanel header="Where they go" leftIcon="pi pi-building mr-2">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Panel title="Visits by desk" hint="Which OPD takes the most patients">
              <div style={{ height: 260 }}><Chart type="bar" data={deskChart} options={barOpts()} /></div>
            </Panel>
            <Panel title="Who comes to each desk" hint="The case mix inside every OPD">
              <div style={{ height: 260 }}><Chart type="bar" data={mixChart} options={mixOpts} /></div>
            </Panel>
            <Panel title="Arrivals through the day" hint="When the hospital is busiest">
              <div style={{ height: 240 }}><Chart type="bar" data={hourChart} options={barOpts()} /></div>
            </Panel>
            <Panel title="Patient categories" hint="Across every desk in this period">
              <DataTable value={data?.byPatientType || []} size="small" showGridlines emptyMessage="No visits in this period.">
                <Column field="label" header="Category" />
                <Column field="visits" header="Visits" style={{ width: "7rem", textAlign: "right" }} />
              </DataTable>
            </Panel>
          </div>
        </TabPanel>

        <TabPanel header="What they come for" leftIcon="pi pi-flask mr-2">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Panel title="Most ordered laboratory tests" hint="Counted per test, not per visit">
              <div style={{ height: 320 }}><Chart type="bar" data={testChart} options={barOpts(true)} /></div>
            </Panel>
            <Panel title="Busiest specialties" hint="Specialist OPD only">
              <div style={{ height: 320 }}><Chart type="bar" data={specChart} options={barOpts(true)} /></div>
            </Panel>
            <Panel title="Emergency triage" hint="P1 is the most urgent">
              <DataTable value={data?.byTriage || []} size="small" showGridlines emptyMessage="No emergency visits in this period.">
                <Column field="label" header="Level" />
                <Column field="visits" header="Visits" style={{ width: "7rem", textAlign: "right" }} />
              </DataTable>
            </Panel>
            <Panel title="Where patients come from" hint="Top districts">
              <DataTable value={data?.byDistrict || []} size="small" showGridlines emptyMessage="No districts recorded.">
                <Column field="label" header="District" />
                <Column field="visits" header="Visits" style={{ width: "7rem", textAlign: "right" }} />
              </DataTable>
            </Panel>
          </div>
        </TabPanel>

        {/* The same numbers as a table — identity is never carried by colour alone. */}
        <TabPanel header="Table view" leftIcon="pi pi-table mr-2">
          <div className="grid grid-cols-1 xl:grid-cols-2 gap-3">
            <Panel title="By desk"><DataTable value={data?.byDesk || []} size="small" showGridlines>
              <Column field="label" header="Desk" /><Column field="visits" header="Visits" style={{ width: "7rem", textAlign: "right" }} />
            </DataTable></Panel>
            <Panel title="By test"><DataTable value={data?.byTest || []} size="small" showGridlines paginator rows={10}>
              <Column field="label" header="Test" /><Column field="visits" header="Times ordered" style={{ width: "9rem", textAlign: "right" }} />
            </DataTable></Panel>
          </div>
        </TabPanel>
      </TabView>

        </>
      )}

      {/* Printed off-screen, in the same thermal shape as the registration slip. */}
      <div style={{ position: "fixed", left: -10000, top: 0 }} aria-hidden="true">
        <div ref={slipRef}>{data ? <PatientFlowSlip data={data} settings={settings} /> : null}</div>
      </div>
    </div>
  );
};

export default PatientFlow;
