import { useSettings } from "@/hooks/useSettings";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";
import { SlipShell, SlipHeader, KV, KVPair, scale } from "@/components/common/thermalSlip";

const fmtDate = (s) => (s ? new Date(s).toLocaleDateString("en-PK", { day: "2-digit", month: "short", year: "numeric" }) : "—");
const hourLabel = (h) => (h == null ? "—" : `${((h % 12) || 12)}${h < 12 ? "am" : "pm"}`);

/**
 * PATIENT FLOW REPORT — printed on the same 80mm roll as the registration ticket.
 *
 * A hospital that prints its slips on a thermal roll has no A4 printer at the desk, so an analytics
 * report that only exists as a PDF is a report nobody in that building can hold. This is the same
 * shell, the same letterhead and the same type scale as the Out-Door Patient Ticket — it just carries
 * counts instead of one patient.
 *
 * Ranked lists are cut to the top few: the roll is narrow and a ranking's value is in its head, not
 * its tail. The screen has the full table for anyone who needs it.
 */
const Section = ({ title, s, children }) => (
  <>
    <div style={{ borderTop: "1px dashed #000", margin: "5px 0 3px" }} />
    <div style={{ fontSize: s.xs, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.08em", marginBottom: 2 }}>
      {title}
    </div>
    {children}
  </>
);

/** A ranked line: name on the left, count on the right, with its share underneath the leader. */
const RankRow = ({ rank, label, value, s }) => (
  <div style={{ display: "flex", gap: 6, fontSize: s.base, lineHeight: s.line }}>
    <span style={{ fontWeight: 700, width: 14 }}>{rank}.</span>
    <span style={{ flex: 1, minWidth: 0, wordBreak: "break-word" }}>{label}</span>
    <span style={{ fontWeight: 800 }}>{value}</span>
  </div>
);

export const PatientFlowSlip = ({ data, settings: settingsOverride }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;
  if (!data) return null;
  const s = scale(false);
  const t = data.totals || {};
  const w = data.window || {};

  const top = (rows, n = 5) => (rows || []).slice(0, n);

  return (
    <SlipShell>
      <SlipHeader settings={settings} badge="PATIENT FLOW REPORT"
        sub={`${fmtDate(w.startDate)} - ${fmtDate(w.endDate)}`} s={s} />

      <KVPair s={s}
        left={<KV label="Days:" value={`${w.days || 1}`} s={s} />}
        right={<KV label="Printed:" value={new Date().toLocaleDateString("en-PK")} s={s} />} />

      <Section title="Totals" s={s}>
        <KVPair s={s}
          left={<KV label="Visits:" value={`${t.visits ?? 0}`} s={s} />}
          right={<KV label="Patients:" value={`${t.patients ?? 0}`} s={s} />} />
        <KVPair s={s}
          left={<KV label="Per day:" value={`${t.perDay ?? 0}`} s={s} />}
          right={<KV label="Busiest:" value={hourLabel(t.busiestHour)} s={s} />} />
        <KV label="Free visits:" value={`${t.free ?? 0}`} s={s} />
      </Section>

      <Section title="Busiest desks" s={s}>
        {top(data.byDesk).map((d, i) => <RankRow key={d.key} rank={i + 1} label={d.label} value={d.visits} s={s} />)}
        {!data.byDesk?.length ? <div style={{ fontSize: s.sm }}>No visits in this period.</div> : null}
      </Section>

      <Section title="Patient categories" s={s}>
        {top(data.byPatientType).map((d, i) => <RankRow key={d.key} rank={i + 1} label={d.label} value={d.visits} s={s} />)}
        {!data.byPatientType?.length ? <div style={{ fontSize: s.sm }}>None recorded.</div> : null}
      </Section>

      {data.byTest?.length ? (
        <Section title="Most ordered tests" s={s}>
          {top(data.byTest).map((d, i) => <RankRow key={d.key} rank={i + 1} label={d.label} value={d.visits} s={s} />)}
        </Section>
      ) : null}

      {data.bySpecialty?.length ? (
        <Section title="Busiest specialties" s={s}>
          {top(data.bySpecialty).map((d, i) => <RankRow key={d.key} rank={i + 1} label={d.label} value={d.visits} s={s} />)}
        </Section>
      ) : null}

      {data.byTriage?.length ? (
        <Section title="Emergency triage" s={s}>
          {top(data.byTriage).map((d, i) => <RankRow key={d.key} rank={i + 1} label={d.label} value={d.visits} s={s} />)}
        </Section>
      ) : null}

      <div style={{ borderTop: "1px solid #000", margin: "6px 0 3px" }} />
      <div style={{ fontSize: s.xs, textAlign: "center" }}>Counts are visits, not amounts.</div>
      {settings?.receiptFooter ? (
        <div style={{ fontSize: s.xs, textAlign: "center", fontWeight: 600, marginTop: 2 }}>{settings.receiptFooter}</div>
      ) : null}
      <SlipBrandFooter mono oneLine />
    </SlipShell>
  );
};

export default PatientFlowSlip;
