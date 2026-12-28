import { useMemo } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";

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

// "HH:MM" <-> Date, same convention as the day-end-closing-time picker (features/settings/components/
// HospitalSetup.jsx) — stored/emitted as a 24-hour string, picked with a 12-hour AM/PM clock.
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

const EMPTY_SHIFT = { startTime: "09:00", endTime: "17:00", slotLength: 15, label: "" };

/**
 * Weekly schedule builder for a doctor — a day can hold SEVERAL shifts (e.g. a morning shift and a
 * separate evening shift on the same day), not just one window.
 *
 * value: flat array of shifts — [{ day, startTime, endTime, slotLength, label }]
 * onChange: receives the updated flat array. Times are "HH:MM" 24-hour strings, slotLength is
 * minutes, `label` is an optional free-text tag ("Morning" / "Evening" / ...) shown next to the
 * times — matching the conventions used by appointments/settings elsewhere in the app.
 */
export const ScheduleEditor = ({ value = [], onChange }) => {
  // Each day's shifts, tagged with their index in the flat `value` array so edits/removals target
  // the right entry without reshuffling the rest.
  const byDay = useMemo(() => {
    const map = {};
    DAYS.forEach((d) => { map[d] = []; });
    (value || []).forEach((s, idx) => { if (s?.day && map[s.day]) map[s.day].push({ ...s, idx }); });
    return map;
  }, [value]);

  const addShift = (day) => onChange?.([...(value || []), { day, ...EMPTY_SHIFT }]);
  const removeShift = (idx) => onChange?.((value || []).filter((_, i) => i !== idx));
  const updateShift = (idx, patch) => onChange?.((value || []).map((s, i) => (i === idx ? { ...s, ...patch } : s)));

  const isBadWindow = (s) =>
    !TIME_REGEX.test(s.startTime) || !TIME_REGEX.test(s.endTime) || toMinutes(s.startTime) >= toMinutes(s.endTime);

  // Same-day overlap, mirroring the server's own rule, so it's caught here before the save round-trip.
  const dayOverlaps = (day) => {
    const shifts = byDay[day]
      .filter((s) => !isBadWindow(s))
      .sort((a, b) => toMinutes(a.startTime) - toMinutes(b.startTime));
    for (let i = 1; i < shifts.length; i += 1) {
      if (toMinutes(shifts[i].startTime) < toMinutes(shifts[i - 1].endTime)) return true;
    }
    return false;
  };

  return (
    <div className="flex flex-col gap-3">
      {DAYS.map((day) => {
        const shifts = byDay[day];
        const overlap = dayOverlaps(day);
        return (
          <div key={day} className="border rounded-sm p-3">
            <div className="flex items-center justify-between mb-2">
              <span className="font-semibold">{day}</span>
              <Button type="button" label="Add shift" icon="pi pi-plus" size="small" text onClick={() => addShift(day)} />
            </div>

            {shifts.length === 0 ? (
              <p className="text-sm text-gray-400">Not scheduled</p>
            ) : (
              <>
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
              </>
            )}

            {shifts.some(isBadWindow) && (
              <p className="mt-2 text-red-500 text-sm">
                Each shift's start time must be before its end time.
              </p>
            )}
            {overlap && (
              <p className="mt-2 text-red-500 text-sm">
                Shifts on {day} overlap — adjust the times so they don&apos;t overlap.
              </p>
            )}
          </div>
        );
      })}
    </div>
  );
};

export default ScheduleEditor;
