import { useMemo } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

// "HH:MM" <-> Date, same convention ScheduleEditor uses for its own time pickers.
const timeToDate = (hm) => {
  const [h, m] = (TIME_REGEX.test(hm) ? hm : "09:00").split(":").map(Number);
  const d = new Date();
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
};
const dateToTime = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}`;
};

// "YYYY-MM-DD" <-> Date, in LOCAL time (not toISOString, which would shift the date at UTC offsets
// west of Greenwich) — a shift on "2026-12-05" must stay the 5th in the clinic's own timezone.
const isoToDate = (iso) => {
  const [y, m, d] = iso.split("-").map(Number);
  return new Date(y, m - 1, d);
};
const dateToIso = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const fmtDate = (iso) => isoToDate(iso).toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });

const EMPTY_SHIFT = { startTime: "09:00", endTime: "17:00", slotLength: 15, label: "" };

/**
 * Monthly (dated) schedule builder for a doctor — independent of their recurring Weekly Schedule.
 * Pick specific calendar dates and give each its own shift(s); for a doctor whose month doesn't
 * follow a simple weekly repeat, or who just needs a handful of one-off dates on top of it.
 *
 * value: flat array — [{ date: "YYYY-MM-DD", startTime, endTime, slotLength, label }]
 * onChange: receives the updated flat array.
 */
export const MonthlyScheduleEditor = ({ value = [], onChange }) => {
  // Distinct dates already in use, tagged with each shift's index in the flat `value` array.
  const byDate = useMemo(() => {
    const map = {};
    (value || []).forEach((s, idx) => {
      if (!s?.date) return;
      (map[s.date] ||= []).push({ ...s, idx });
    });
    return map;
  }, [value]);

  const sortedDates = useMemo(() => Object.keys(byDate).sort(), [byDate]);
  const calendarValue = useMemo(() => sortedDates.map(isoToDate), [sortedDates]);

  // The calendar is the add/remove control for WHICH dates exist; picking a new date seeds it with
  // one default shift, deselecting a date drops every shift that belonged to it.
  const onDatesChange = (e) => {
    const nextIsos = (e.value || []).map(dateToIso);
    const nextSet = new Set(nextIsos);
    const prevSet = new Set(sortedDates);
    const added = nextIsos.filter((iso) => !prevSet.has(iso));
    const kept = (value || []).filter((s) => nextSet.has(s.date));
    onChange?.([...kept, ...added.map((date) => ({ date, ...EMPTY_SHIFT }))]);
  };

  const addShift = (date) => onChange?.([...(value || []), { date, ...EMPTY_SHIFT }]);
  const removeShift = (idx) => onChange?.((value || []).filter((_, i) => i !== idx));
  const updateShift = (idx, patch) => onChange?.((value || []).map((s, i) => (i === idx ? { ...s, ...patch } : s)));

  const isBadWindow = (s) =>
    !TIME_REGEX.test(s.startTime) || !TIME_REGEX.test(s.endTime) || toMinutes(s.startTime) >= toMinutes(s.endTime);

  const dateOverlaps = (date) => {
    const shifts = byDate[date]
      .filter((s) => !isBadWindow(s))
      .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
    for (let i = 1; i < shifts.length; i += 1) {
      if (toMinutes(shifts[i].startTime) < toMinutes(shifts[i - 1].endTime)) return true;
    }
    return false;
  };

  return (
    <div className="flex flex-col gap-3">
      <Calendar
        value={calendarValue}
        onChange={onDatesChange}
        selectionMode="multiple"
        showIcon
        icon="pi pi-calendar-plus"
        placeholder="Pick one or more dates"
        className="w-full"
        inputClassName="w-full"
        showButtonBar
      />

      {sortedDates.length === 0 ? (
        <p className="text-sm text-gray-400">No dated shifts yet — pick a date above to add one.</p>
      ) : (
        sortedDates.map((date) => {
          const shifts = byDate[date];
          const overlap = dateOverlaps(date);
          return (
            <div key={date} className="border rounded-sm p-3">
              <div className="flex items-center justify-between mb-2">
                <span className="font-semibold">{fmtDate(date)}</span>
                <Button type="button" label="Add shift" icon="pi pi-plus" size="small" text onClick={() => addShift(date)} />
              </div>

              <div className="hidden sm:grid grid-cols-12 gap-2 mb-1 text-xs font-semibold text-gray-500">
                <span className="col-span-3">Label (optional)</span>
                <span className="col-span-3">Start time</span>
                <span className="col-span-3">End time</span>
                <span className="col-span-2">Slot (min)</span>
              </div>
              <div className="flex flex-col gap-2">
                {shifts.map((s) => (
                  <div key={s.idx} className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center">
                    <div className="col-span-2 sm:col-span-3">
                      <InputText
                        value={s.label || ""}
                        placeholder="e.g. Morning"
                        className="w-full"
                        onChange={(e) => updateShift(s.idx, { label: e.target.value })}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Calendar
                        value={timeToDate(s.startTime)}
                        timeOnly
                        hourFormat="12"
                        showIcon
                        icon="pi pi-clock"
                        className={`w-full ${isBadWindow(s) ? "p-invalid" : ""}`}
                        onChange={(e) => e.value && updateShift(s.idx, { startTime: dateToTime(e.value) })}
                      />
                    </div>
                    <div className="sm:col-span-3">
                      <Calendar
                        value={timeToDate(s.endTime)}
                        timeOnly
                        hourFormat="12"
                        showIcon
                        icon="pi pi-clock"
                        className={`w-full ${isBadWindow(s) ? "p-invalid" : ""}`}
                        onChange={(e) => e.value && updateShift(s.idx, { endTime: dateToTime(e.value) })}
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <InputNumber
                        value={s.slotLength}
                        min={5}
                        max={120}
                        step={5}
                        className="w-full"
                        inputClassName="w-full"
                        onChange={(e) => updateShift(s.idx, { slotLength: e.value ?? 15 })}
                      />
                    </div>
                    <div className="sm:col-span-1 flex justify-end">
                      <Button type="button" icon="pi pi-trash" size="small" text severity="danger"
                        tooltip="Remove shift" tooltipOptions={{ position: "top" }}
                        onClick={() => removeShift(s.idx)} />
                    </div>
                  </div>
                ))}
              </div>

              {shifts.some(isBadWindow) && (
                <p className="mt-2 text-red-500 text-sm">
                  Each shift's start time must be before its end time.
                </p>
              )}
              {overlap && (
                <p className="mt-2 text-red-500 text-sm">
                  Shifts on {fmtDate(date)} overlap — adjust the times so they don&apos;t overlap.
                </p>
              )}
            </div>
          );
        })
      )}
    </div>
  );
};

export default MonthlyScheduleEditor;
