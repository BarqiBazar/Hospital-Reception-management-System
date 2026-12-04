import { useState } from "react";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";
import { SelectButton } from "primereact/selectbutton";

const MODE_OPTIONS = [
  { label: "Single day", value: "single" },
  { label: "Range", value: "range" },
];

/**
 * Reusable date filter used across the reporting screens. Supports quick presets, a SINGLE specific day,
 * or a FROM–TO range. Calls `onApply(startDate, endDate)` (both JS Dates) on Apply and preset clicks.
 */
export const DateRangeFilter = ({ onApply, loading, initialStart, initialEnd, initialMode = "single" }) => {
  const [mode, setMode] = useState(initialMode);
  const [start, setStart] = useState(initialStart || new Date());
  const [end, setEnd] = useState(initialEnd || new Date());

  // Monday-based start of the week that contains `d`.
  const weekStart = (d) => { const x = new Date(d); const off = (x.getDay() + 6) % 7; x.setDate(x.getDate() - off); return x; };

  const preset = (kind) => {
    const now = new Date();
    let s = new Date(), e = now, m = "range";
    if (kind === "today") { s = now; e = now; m = "single"; }
    else if (kind === "yesterday") { s = new Date(); s.setDate(now.getDate() - 1); e = new Date(s); m = "single"; }
    else if (kind === "7d") { s = new Date(); s.setDate(now.getDate() - 6); }
    else if (kind === "week") { s = weekStart(now); }
    else if (kind === "30d") { s = new Date(); s.setDate(now.getDate() - 29); }
    else if (kind === "month") { s = new Date(now.getFullYear(), now.getMonth(), 1); }
    else if (kind === "year") { s = new Date(now.getFullYear(), 0, 1); }
    setMode(m); setStart(s); setEnd(e);
    onApply?.(s, m === "single" ? s : e);
  };

  const apply = () => onApply?.(start, mode === "single" ? start : end);

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button label="Today" size="small" text onClick={() => preset("today")} />
      <Button label="Yesterday" size="small" text onClick={() => preset("yesterday")} />
      <Button label="7 days" size="small" text onClick={() => preset("7d")} />
      <Button label="This week" size="small" text onClick={() => preset("week")} />
      <Button label="30 days" size="small" text onClick={() => preset("30d")} />
      <Button label="This month" size="small" text onClick={() => preset("month")} />
      <Button label="This year" size="small" text onClick={() => preset("year")} />

      <SelectButton value={mode} options={MODE_OPTIONS} onChange={(e) => e.value && setMode(e.value)} allowEmpty={false} />

      <span className="text-xs text-gray-400">{mode === "range" ? "From" : "Date"}</span>
      <Calendar value={start} onChange={(e) => setStart(e.value)} dateFormat="dd M yy" maxDate={new Date()} showButtonBar readOnlyInput style={{ width: "9.5rem" }} />
      {mode === "range" && (
        <>
          <span className="text-xs text-gray-400">To</span>
          <Calendar value={end} onChange={(e) => setEnd(e.value)} dateFormat="dd M yy" maxDate={new Date()} minDate={start} showButtonBar readOnlyInput style={{ width: "9.5rem" }} />
        </>
      )}
      <Button label="Apply" icon="pi pi-search" size="small" onClick={apply} loading={loading} />
    </div>
  );
};
