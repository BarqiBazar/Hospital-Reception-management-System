import { useState } from "react";
import { Dialog } from "primereact/dialog";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";
import { useSettings } from "@/hooks/useSettings";
import { exportDoctorSchedulePdf, scheduleRangeOf } from "../utils/scheduleExport";

const MODES = [
  { label: "Weekly", value: "weekly" },
  { label: "Monthly", value: "monthly" },
];

const fmtShort = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });

/**
 * Lets the Super Admin / MS pick a week or a month and download the doctor roster for it as a
 * wall-poster PDF (actual calendar dates, not just weekday names) — see utils/scheduleExport.
 */
export const ScheduleDownloadDialog = ({ visible, onHide, doctors }) => {
  const { settings } = useSettings();
  const [mode, setMode] = useState("weekly");
  const [refDate, setRefDate] = useState(new Date());

  const { start, end } = scheduleRangeOf(mode, refDate);
  const rangeLabel = mode === "monthly"
    ? start.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
    : `${fmtShort(start)} – ${fmtShort(end)}`;

  const download = () => {
    exportDoctorSchedulePdf({ mode, referenceDate: refDate, doctors, settings });
    onHide?.();
  };

  return (
    <Dialog visible={visible} onHide={onHide} modal draggable={false} style={{ width: "28rem" }}
      header={
        <div className="flex items-center gap-2.5">
          <i className="pi pi-file-pdf text-blue-500 text-xl" />
          <span className="text-lg font-semibold">Download Doctor Schedule</span>
        </div>
      }>
      <div className="flex flex-col gap-4">
        <p className="text-sm text-gray-500 -mt-2">
          Pick a week or a month to print as a wall notice — every date gets the doctors actually on
          duty that day, from each doctor's weekly timing.
        </p>

        <div>
          <label className="block text-sm font-medium mb-1.5">Schedule type</label>
          <SelectButton value={mode} options={MODES} onChange={(e) => e.value && setMode(e.value)} />
        </div>

        <div>
          <label className="block text-sm font-medium mb-1.5">{mode === "monthly" ? "Any date in the month" : "Any date in the week"}</label>
          <Calendar value={refDate} onChange={(e) => e.value && setRefDate(e.value)}
            {...(mode === "monthly" ? { view: "month", dateFormat: "mm/yy" } : {})}
            showIcon className="w-full" inputClassName="w-full" />
        </div>

        <div className="rounded-lg bg-blue-50 px-3 py-2 text-sm text-blue-700">
          <i className="pi pi-calendar mr-1.5" />{rangeLabel}
        </div>

        <div className="flex justify-end gap-2 pt-1">
          <Button label="Cancel" text onClick={onHide} />
          <Button label="Download PDF" icon="pi pi-download" onClick={download} />
        </div>
      </div>
    </Dialog>
  );
};
