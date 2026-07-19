import { useMemo } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Checkbox } from "primereact/checkbox";

const DAYS = [
  "Monday",
  "Tuesday",
  "Wednesday",
  "Thursday",
  "Friday",
  "Saturday",
  "Sunday",
];

const TIME_REGEX = /^([01]\d|2[0-3]):([0-5]\d)$/;

const toMinutes = (t) => {
  const [h, m] = t.split(":").map(Number);
  return h * 60 + m;
};

/**
 * Weekly schedule builder for a doctor.
 *
 * value: array of enabled-day windows — [{ day, startTime, endTime, slotLength }]
 * onChange: receives the updated array (only enabled days are included).
 *
 * Times are "HH:MM" 24-hour strings and slotLength is minutes, matching the
 * conventions used by appointment/settings elsewhere in the app.
 */
export const ScheduleEditor = ({ value = [], onChange }) => {
  // Build a per-day lookup so each row can render its current state.
  const byDay = useMemo(() => {
    const map = {};
    (value || []).forEach((s) => {
      if (s?.day) map[s.day] = s;
    });
    return map;
  }, [value]);

  const rows = DAYS.map((day) => {
    const existing = byDay[day];
    return {
      day,
      enabled: !!existing,
      startTime: existing?.startTime ?? "09:00",
      endTime: existing?.endTime ?? "17:00",
      slotLength: existing?.slotLength ?? 15,
    };
  });

  // Rebuild the enabled-days array from a full row set and bubble it up.
  const emit = (nextRows) => {
    const next = nextRows
      .filter((r) => r.enabled)
      .map(({ day, startTime, endTime, slotLength }) => ({
        day,
        startTime,
        endTime,
        slotLength,
      }));
    onChange?.(next);
  };

  const updateRow = (day, patch) => {
    emit(rows.map((r) => (r.day === day ? { ...r, ...patch } : r)));
  };

  const isBadWindow = (r) =>
    r.enabled &&
    (!TIME_REGEX.test(r.startTime) ||
      !TIME_REGEX.test(r.endTime) ||
      toMinutes(r.startTime) >= toMinutes(r.endTime));

  return (
    <div className="border rounded-sm p-3">
      <div className="hidden sm:grid grid-cols-12 gap-2 mb-2 text-sm font-semibold text-gray-600">
        <span className="col-span-3">Day</span>
        <span className="col-span-3">Start (HH:MM)</span>
        <span className="col-span-3">End (HH:MM)</span>
        <span className="col-span-3">Slot (min)</span>
      </div>

      <div className="flex flex-col gap-2">
        {rows.map((r) => (
          <div
            key={r.day}
            className="grid grid-cols-2 sm:grid-cols-12 gap-2 items-center"
          >
            <label className="col-span-2 sm:col-span-3 flex items-center gap-2">
              <Checkbox
                checked={r.enabled}
                onChange={(e) => updateRow(r.day, { enabled: e.checked })}
              />
              <span>{r.day}</span>
            </label>

            <div className="sm:col-span-3">
              <InputText
                value={r.startTime}
                disabled={!r.enabled}
                placeholder="HH:MM"
                className={`w-full ${isBadWindow(r) ? "p-invalid" : ""}`}
                onChange={(e) => updateRow(r.day, { startTime: e.target.value })}
              />
            </div>

            <div className="sm:col-span-3">
              <InputText
                value={r.endTime}
                disabled={!r.enabled}
                placeholder="HH:MM"
                className={`w-full ${isBadWindow(r) ? "p-invalid" : ""}`}
                onChange={(e) => updateRow(r.day, { endTime: e.target.value })}
              />
            </div>

            <div className="sm:col-span-3">
              <InputNumber
                value={r.slotLength}
                disabled={!r.enabled}
                min={5}
                max={120}
                step={5}
                className="w-full"
                inputClassName="w-full"
                onChange={(e) => updateRow(r.day, { slotLength: e.value ?? 15 })}
              />
            </div>
          </div>
        ))}
      </div>

      {rows.some(isBadWindow) && (
        <p className="mt-2 text-red-500 text-sm">
          Each working day needs a valid start &amp; end time (HH:MM) with start before end.
        </p>
      )}
    </div>
  );
};

export default ScheduleEditor;
