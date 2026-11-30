import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, KV, KVPair, QrRow, SerialRow, BlankWriteArea, PatientBlock, useSlipLayout, scale } from "@/components/common/thermalSlip";

/**
 * PATIENT HISTORY SHEET — the Emergency slip, printed on the 80mm thermal roll.
 *
 * Carries everything the A4 form did: patient ID · Serial · Date/Time · Triage level · Name · S/O-D/O-W/O ·
 * CNIC · Age/Sex · Address · mode of arrival · brought-by · the MLC block · patient category and the
 * "services & tests free" statement — plus the scannable patient-ID QR.
 *
 * This is a RECEIPT: it carries no doctor's writing area — clinical notes belong on the case notes,
 * so the slip stays short. Triage level is stated large so it reads at a glance. Arrival time is the
 * token's save time (createdAt). Emergency is free.
 */
export const PatientHistorySheet = ({ transaction, settings: settingsOverride, preview = false, compact = false, fill = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!transaction) return null;
  const t = transaction;
  const s = scale(compact);
  const { writingInches } = useSlipLayout();

  const created = t.createdAt ? new Date(t.createdAt) : new Date();
  const dateStr = created.toLocaleDateString("en-PK", { day: "2-digit", month: "2-digit", year: "numeric" });
  const timeStr = created.toLocaleTimeString("en-PK", { hour: "2-digit", minute: "2-digit" });
  const broughtBy = [t.broughtByName, t.broughtByRelation].filter(Boolean).join(" · ");
  const autoHint = preview ? "on register" : "";

  return (
    <SlipShell compact={compact} fill={fill}>
      <SlipHeader settings={settings} badge="EMERGENCY" sub={t.emergencyLevel ? `TRIAGE ${t.emergencyLevel}` : ""} s={s} />

      {/* Serial on the date row in bold — the triage level is already stated in the letterhead. */}
      <SerialRow label="Serial:" value={t.tokenNumber != null ? `${t.tokenNumber}` : null}
        placeholder={autoHint || "--"} s={s}
        right={<KV label="Date:" value={`${dateStr} ${timeStr}`} s={s} />} />
      <KVPair s={s} wrap
        left={<KV label="ID:" value={t.patient_ref || ""} placeholder={autoHint} s={s} />}
        right={<KV label="Arrival:" value={t.arrivalMode || ""} s={s} />} />

      {/* Patient details with the code beside them — the printed slip composes the same band as one
          raster image so the two columns survive a printer that cannot lay them out itself. */}
      <QrRow value={t.patient_ref} s={s}>
        <PatientBlock t={t} settings={settings} s={s} />
        {broughtBy ? <KV label="Brought By:" value={broughtBy} s={s} /> : null}
      </QrRow>
      {t.patient_cnic ? <KV label="CNIC:" value={t.patient_cnic} s={s} /> : null}
      {broughtBy ? <KV label="Brought By:" value={broughtBy} s={s} /> : null}

      {/* Medico-legal case — police station + reference, boxed so it cannot be missed. */}
      {t.isMLC ? (
        <div style={{ border: "2px solid #000", padding: "2px 4px", marginTop: 3 }}>
          <div style={{ fontSize: s.sm, fontWeight: 800, letterSpacing: "0.06em", textAlign: "center" }}>
            MEDICO-LEGAL CASE
          </div>
          <KV label="Station:" value={t.mlcStation || ""} s={s} />
          <KV label="Ref No:" value={t.mlcRef || ""} s={s} />
        </div>
      ) : null}

      {settings?.receiptFooter ? (
        <div style={{ fontSize: s.xs, textAlign: "center", fontWeight: 600, marginTop: 2 }}>
          {settings.receiptFooter}
        </div>
      ) : null}
      <BlankWriteArea inches={writingInches} s={s} compact={compact} fill={fill} />

      {/* The QR is only useful if the patient still has the slip on the next visit. */}
      <div style={{ fontSize: s.xs, textAlign: "center", marginTop: 2 }}>
        Please keep this slip for your next visit
      </div>
      <SlipBrandFooter mono compact={compact} oneLine />
    </SlipShell>
  );
};
