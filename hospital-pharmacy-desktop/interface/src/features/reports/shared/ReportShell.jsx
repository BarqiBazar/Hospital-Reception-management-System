import { useState } from "react";
import { Button } from "primereact/button";

/** A labelled filter control — the building block for the left filter rail. */
export const FilterField = ({ label, hint, children }) => (
  <div>
    {label && <label className="block text-xs font-semibold text-gray-500 mb-1.5 uppercase tracking-wide">{label}</label>}
    {children}
    {hint && <div className="text-[10px] text-gray-400 mt-1">{hint}</div>}
  </div>
);

/**
 * Shared report layout. One consistent flow for every report screen:
 *   • a FILTER rail on the LEFT (collapsible),
 *   • the working area (`children`) taking the rest,
 *   • an optional printable REPORT panel that is HIDDEN by default and revealed with a Show/Hide toggle.
 * When the report is shown it sits to the RIGHT of the work area; hide it and the work area is full-width.
 */
export const ReportShell = ({
  icon = "pi pi-chart-bar", accent = "#2563eb",
  title, subtitle, filters, actions, children,
  report, reportLabel = "report", defaultShowReport = false,
  filterTitle = "Filters",
}) => {
  const [filtersOpen, setFiltersOpen] = useState(true);
  const [showReport, setShowReport] = useState(defaultShowReport);
  const hasReport = report != null;

  return (
    <div className="p-3 md:p-4 space-y-3">
      {/* Header */}
      <div className="flex items-center gap-2 flex-wrap">
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: accent, color: "#fff" }}>
          <i className={icon} style={{ fontSize: "1.25rem" }} />
        </span>
        <div className="leading-tight mr-auto min-w-0">
          <div className="text-2xl font-bold truncate">{title}</div>
          {subtitle && <div className="text-xs text-gray-500">{subtitle}</div>}
        </div>
        {actions}
        {hasReport && (
          <Button size="small" severity={showReport ? undefined : "secondary"} outlined
            icon={showReport ? "pi pi-eye-slash" : "pi pi-eye"}
            label={showReport ? `Hide ${reportLabel}` : `Show ${reportLabel}`}
            onClick={() => setShowReport((v) => !v)} />
        )}
        <Button size="small" text icon={filtersOpen ? "pi pi-filter-slash" : "pi pi-filter"}
          label={filtersOpen ? "Hide filters" : "Filters"} onClick={() => setFiltersOpen((v) => !v)} />
      </div>

      {/* Filter rail (left) + work/report (right) */}
      <div className={`grid grid-cols-1 gap-4 items-start ${filtersOpen ? "xl:grid-cols-[330px_minmax(0,1fr)]" : ""}`}>
        {filtersOpen && (
          <aside className="rounded-xl border p-3.5 space-y-4 xl:sticky xl:top-3" style={{ borderColor: "#e5e7eb", background: "#fff" }}>
            <div className="flex items-center gap-2 text-sm font-semibold pb-2 border-b" style={{ color: accent }}>
              <i className="pi pi-sliders-h" /> {filterTitle}
            </div>
            {filters}
          </aside>
        )}
        <main className="min-w-0">
          {hasReport && showReport ? (
            <div className="grid grid-cols-1 gap-4 items-start xl:grid-cols-[minmax(0,1fr)_minmax(0,560px)]">
              <div className="min-w-0">{children}</div>
              <div className="min-w-0">{report}</div>
            </div>
          ) : children}
        </main>
      </div>
    </div>
  );
};
