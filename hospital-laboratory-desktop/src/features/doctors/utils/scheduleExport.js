import { jsPDF } from "jspdf";
import "jspdf-autotable";
import { DOONKHAV_NAME, DOONKHAV_PHONE, DOONKHAV_URL } from "@/components/common/SlipBrandFooter";
import { AJK_HEALTH_LOGO, AJK_STATE_LOGO } from "@/assets/ajkLogos";

const GOVT_LINE = "Government of AJK - Health Department";

// Same weekday keys the doctor's own recurring schedule uses (server/controllers/doctor.controller.js).
const DAY_NAMES = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];

const toMin = (t) => { const [h, m] = String(t || "").split(":").map(Number); return (h || 0) * 60 + (m || 0); };
const fmtDate = (d) => d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short", year: "numeric" });
const fmtDateShort = (d) => d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
// Local-time "YYYY-MM-DD", matching how MonthlyScheduleEditor stores a doctor's dated shifts —
// never toISOString, which would shift the date at UTC offsets west of Greenwich.
const toIso = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };

/** The Monday on or before `d` — a week always starts there, whatever day was picked. */
const mondayOf = (d) => {
  const n = new Date(d);
  const dow = n.getDay(); // 0=Sun..6=Sat
  const diff = dow === 0 ? -6 : 1 - dow;
  n.setDate(n.getDate() + diff);
  n.setHours(0, 0, 0, 0);
  return n;
};

/** Every calendar date in the range, inclusive. */
const datesBetween = (start, end) => {
  const out = [];
  const d = new Date(start);
  while (d <= end) { out.push(new Date(d)); d.setDate(d.getDate() + 1); }
  return out;
};

/**
 * The date range a mode+referenceDate describes.
 * weekly: the Monday-to-Sunday week the reference date falls in.
 * monthly: the whole calendar month the reference date falls in.
 */
export const scheduleRangeOf = (mode, referenceDate) => {
  const ref = referenceDate instanceof Date ? referenceDate : new Date(referenceDate);
  if (mode === "monthly") {
    const start = new Date(ref.getFullYear(), ref.getMonth(), 1);
    const end = new Date(ref.getFullYear(), ref.getMonth() + 1, 0);
    end.setHours(0, 0, 0, 0);
    return { start, end };
  }
  const start = mondayOf(ref);
  const end = new Date(start);
  end.setDate(end.getDate() + 6);
  return { start, end };
};

/**
 * Doctors on duty on a given calendar date — from each doctor's recurring weekday schedule AND
 * their dated Monthly Schedule, combined (a doctor can have either, both, or neither). The two
 * never double up in practice: the weekly pattern is a recurring default, the dated entries are
 * for dates that don't follow it, so both are simply concatenated.
 */
const onDutyFor = (date, doctors) => {
  const dayName = DAY_NAMES[date.getDay()];
  const iso = toIso(date);
  const rows = [];
  (doctors || []).forEach((doc) => {
    const shifts = [
      ...(doc.schedule || []).filter((s) => s.day === dayName),
      ...(doc.monthlySchedule || []).filter((s) => s.date === iso),
    ].sort((a, b) => toMin(a.startTime) - toMin(b.startTime));
    shifts.forEach((s) => {
      rows.push({
        name: doc.name,
        specialization: doc.specialization || "General",
        label: s.label || "",
        startTime: s.startTime,
        endTime: s.endTime,
      });
    });
  });
  return rows;
};

/**
 * Build and download the wall-poster PDF for a doctor roster — every calendar date in the chosen
 * week/month, with the actual doctors on duty that day (derived from each doctor's recurring
 * weekday schedule). Branded like every other printed artifact in the app: hospital name + logo up
 * top, the DoonKhav Technologies line at the bottom of every page.
 *
 * @param {"weekly"|"monthly"} mode
 * @param {Date|string} referenceDate  any date inside the week/month to export
 * @param {object[]} doctors           active doctors, each with its own `schedule` array
 * @param {object} settings            app settings (clinicName, logo) for the letterhead
 */
export const exportDoctorSchedulePdf = ({ mode = "weekly", referenceDate = new Date(), doctors = [], settings = {} }) => {
  const { start, end } = scheduleRangeOf(mode, referenceDate);
  const days = datesBetween(start, end);

  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const pageW = doc.internal.pageSize.getWidth();
  const marginX = 42;
  // Same official Government of AJK letterhead used on every printed slip and lab report in the
  // app (PageSlip.jsx, server/lm/reports/letterhead.js): Health Department emblem on the left, the
  // AJK state emblem on the right, each drawn at ITS OWN aspect ratio (never stretched into a
  // square). Same opt-out as the slips — a private facility can turn the emblems off.
  const showEmblems = settings?.slipLogos !== false;
  const EMBLEM_H = 38;
  const emblemSize = (dataUri) => {
    try {
      const { width, height } = doc.getImageProperties(dataUri);
      return { w: (EMBLEM_H * width) / height, h: EMBLEM_H };
    } catch (e) {
      return { w: EMBLEM_H, h: EMBLEM_H };
    }
  };
  const leftEmblem = showEmblems ? emblemSize(AJK_HEALTH_LOGO) : null;
  const rightEmblem = showEmblems ? emblemSize(AJK_STATE_LOGO) : null;

  const title = mode === "monthly" ? "MONTHLY DOCTOR SCHEDULE" : "WEEKLY DOCTOR SCHEDULE";
  const subtitle = mode === "monthly"
    ? start.toLocaleDateString("en-GB", { month: "long", year: "numeric" })
    : `${fmtDateShort(start)}   –   ${fmtDateShort(end)}`;

  const safe = (s) => `${s ?? ""}`;
  const hospitalName = safe(settings?.clinicName || "Hospital").toUpperCase();
  // A long hospital name is drawn smaller so it still clears the two emblems (same scaling rule
  // the server-side lab letterhead uses, for a consistent look across both documents).
  const nameSize = Math.max(12, Math.min(17, Math.floor(420 / (hospitalName.length * 0.6))));

  // Fixed header height — same four lines + rule on every page, so this is computed once and used
  // both to tell autoTable where to start (before any page is drawn) and to actually draw it.
  const HEADER_TOP = 24;
  const HEADER_BOTTOM = HEADER_TOP + 10 + 20 + 22 + 22 + 12 + 16;
  const drawHeader = () => {
    if (leftEmblem) { try { doc.addImage(AJK_HEALTH_LOGO, "JPEG", marginX, HEADER_TOP, leftEmblem.w, leftEmblem.h); } catch (e) { /* bad image data — text header still prints */ } }
    if (rightEmblem) { try { doc.addImage(AJK_STATE_LOGO, "JPEG", pageW - marginX - rightEmblem.w, HEADER_TOP, rightEmblem.w, rightEmblem.h); } catch (e) { /* bad image data — text header still prints */ } }

    let y = HEADER_TOP + 10;
    doc.setFont("helvetica", "bold").setFontSize(10.5).setTextColor(71, 85, 105);
    doc.text(GOVT_LINE, pageW / 2, y, { align: "center" });
    y += 20;
    doc.setFont("helvetica", "bold").setFontSize(nameSize).setTextColor(15, 23, 42);
    doc.text(hospitalName, pageW / 2, y, { align: "center" });
    y += 22;
    doc.setFillColor(37, 99, 235);
    doc.roundedRect(pageW / 2 - 100, y - 13, 200, 19, 3, 3, "F");
    doc.setFont("helvetica", "bold").setFontSize(11).setTextColor(255, 255, 255);
    doc.text(title, pageW / 2, y, { align: "center" });
    y += 22;
    doc.setFont("helvetica", "normal").setFontSize(10).setTextColor(100, 116, 139);
    doc.text(subtitle, pageW / 2, y, { align: "center" });
    y += 12;
    doc.setDrawColor(203, 213, 225).setLineWidth(1);
    doc.line(marginX, y, pageW - marginX, y);
  };

  const onDutyLines = (date) => {
    const rows = onDutyFor(date, doctors);
    if (!rows.length) return ["No OPD scheduled"];
    return rows.map((r) => `${r.name} — ${r.specialization}${r.label ? ` (${r.label})` : ""}   ${r.startTime} – ${r.endTime}`);
  };

  const body = days.map((d) => {
    const isWeekend = d.getDay() === 0 || d.getDay() === 6;
    return [{ content: fmtDate(d), isWeekend }, { content: onDutyLines(d).join("\n"), isWeekend }];
  });

  doc.autoTable({
    startY: HEADER_BOTTOM,
    margin: { left: marginX, right: marginX, top: HEADER_BOTTOM, bottom: 54 },
    head: [["Date", "Doctors On Duty"]],
    body,
    styles: { font: "helvetica", fontSize: 9.5, cellPadding: 7, textColor: [30, 41, 59], lineColor: [226, 232, 240], lineWidth: 0.5, valign: "top" },
    headStyles: { fillColor: [30, 58, 138], textColor: [255, 255, 255], fontStyle: "bold", fontSize: 10 },
    alternateRowStyles: { fillColor: [248, 250, 252] },
    columnStyles: { 0: { cellWidth: 118, fontStyle: "bold" }, 1: { cellWidth: "auto" } },
    didParseCell: (data) => {
      if (data.section !== "body") return;
      if (data.row.raw[data.column.index]?.isWeekend) data.cell.styles.fillColor = [239, 246, 255];
      if (data.column.index === 1 && data.cell.raw?.content === "No OPD scheduled") {
        data.cell.styles.textColor = [148, 163, 184];
        data.cell.styles.fontStyle = "italic";
      }
    },
    didDrawPage: () => {
      drawHeader();
      const pageH = doc.internal.pageSize.getHeight();
      const n = doc.internal.getNumberOfPages();
      doc.setDrawColor(226, 232, 240).setLineWidth(0.6);
      doc.line(marginX, pageH - 44, pageW - marginX, pageH - 44);
      doc.setFont("helvetica", "bold").setFontSize(8).setTextColor(51, 65, 85);
      doc.text(`Powered by ${DOONKHAV_NAME}`, marginX, pageH - 30);
      doc.setFont("helvetica", "normal").setFontSize(7.5).setTextColor(100, 116, 139);
      doc.text(`${DOONKHAV_PHONE}  ·  ${DOONKHAV_URL.replace(/^https?:\/\//, "").replace(/\/$/, "")}`, marginX, pageH - 19);
      doc.text(`Printed ${new Date().toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" })}`, pageW - marginX, pageH - 30, { align: "right" });
      doc.text(`Page ${n}`, pageW - marginX, pageH - 19, { align: "right" });
    },
  });

  const stamp = mode === "monthly"
    ? start.toLocaleDateString("en-GB", { month: "short", year: "numeric" }).replace(" ", "_")
    : `${fmtDateShort(start)}_to_${fmtDateShort(end)}`.replace(/\s+/g, "_");
  doc.save(`Doctor_Schedule_${mode}_${stamp}.pdf`.replace(/[\\/:*?"<>|]+/g, "-"));
};
