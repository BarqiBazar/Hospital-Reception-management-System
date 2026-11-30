import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, KV, KVPair, QrRow, SerialRow, BlankWriteArea, PatientBlock, useSlipLayout, scale } from "@/components/common/thermalSlip";

/**
 * OUT-DOOR PATIENT TICKET — printed on the 80mm thermal roll (same stock as the Laboratory receipt).
 *
 * Carries every field the old A4 government form did — District, patient ID, Facility, Name, Age, Sex,
 * Father/Husband, CNIC, Monthly OPD Serial No., Date, consulting doctor, patient category and card
 * details — plus the scannable patient-ID QR, laid out as one narrow column.
 *
 * The layout mirrors the printed ESC/POS slip field for field, so what the desk previews is what the
 * patient is handed: serial on the date row, details with the QR beside them, then the doctor's blank
 * clinical-notes area.
 *
 *  - `compact` shrinks it for the on-screen preview.
 *  - `preview` shows the auto-assigned fields (patient ID / Serial No) as hints before saving.
 */
export const OutDoorTicket = ({ transaction, settings: settingsOverride, preview = false, compact = false, fill = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const s = scale(compact);
  const { writingInches } = useSlipLayout();

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const dateStr = created.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = created.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });
  const isSpecialist = t.category?.code === "specialist";
  const opdName = t.opd?.name || (isSpecialist ? "Specialist OPD" : "General OPD");
  // Named only when there is a name to give. "General Consultant" under "GENERAL OPD" was noise.
  const consultant = isSpecialist
    ? [t.category?.name || "Specialist", t.doctor?.name ? `Dr. ${t.doctor.name}` : ""].filter(Boolean).join(" · ")
    : "";
  const autoHint = preview ? "on register" : "";

  return (
    <SlipShell compact={compact} fill={fill}>
      <SlipHeader settings={settings} badge={opdName.toUpperCase()} sub={consultant} s={s} />

      {/* Serial rides the date row in bold — no box, no rules around it, same as the print. */}
      <SerialRow label="Serial:" value={t.tokenNumber != null ? `${t.tokenNumber}` : null}
        placeholder={autoHint || "--"} s={s}
        right={<KV label="Date:" value={`${dateStr} ${timeStr}`} s={s} />} />
      <KVPair s={s} wrap
        left={<KV label="ID:" value={t.patient_ref || ""} placeholder={autoHint} s={s} />}
        right={<KV label="Receipt:" value={t.receiptNumber || t.orderNumber || ""} placeholder={autoHint} s={s} />} />

      {/* Patient details with the code beside them. The printed slip composes this same band as a
          raster image so the two columns survive a printer that cannot lay them out itself. */}
      <QrRow value={t.patient_ref} s={s}>
        <PatientBlock t={t} settings={settings} s={s} />
      </QrRow>



      <BlankWriteArea inches={writingInches} s={s} compact={compact} fill={fill} />

      {settings?.receiptFooter ? (
        <div style={{ fontSize: s.xs, textAlign: "center", fontWeight: 600, marginTop: 3 }}>
          {settings.receiptFooter}
        </div>
      ) : null}
      {/* The QR is only useful if the patient still has the slip on the next visit. */}
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 2 }}>
        Please keep this slip for your next visit
      </div>
      <SlipBrandFooter mono compact={compact} oneLine />
    </SlipShell>
  );
};
