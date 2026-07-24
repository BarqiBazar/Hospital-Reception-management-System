import { useSettings } from "@/hooks/useSettings";
import { SLIP_LOGO_LEFT, SLIP_LOGO_RIGHT } from "@/assets/slipLogos";
import { SlipBrandFooter } from "@/components/common/SlipBrandFooter";

const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";

/** Shared table cell styles for report bodies, sized for compact (preview) or full (print). */
export const sheetStyles = (compact) => {
  const cell = compact ? "4px 7px" : "6px 9px";
  const base = compact ? 10 : 11;
  const sec = compact ? 8.5 : 9.5;
  return {
    base, sec,
    th: { border: "1px solid #111", padding: cell, fontSize: sec, fontWeight: 700, background: "#f1f5f9", textAlign: "left" },
    td: { border: "1px solid #111", padding: cell, fontSize: base },
    numTd: { border: "1px solid #111", padding: cell, fontSize: base, textAlign: "right", fontVariantNumeric: "tabular-nums" },
    sectionTitle: { fontSize: sec, fontWeight: 800, letterSpacing: "0.04em", marginBottom: 3, textTransform: "uppercase" },
  };
};

/**
 * Shared printable report frame — the SAME government-form look as the OPD slips & the Financial
 * Report: left/right logos, a centred title + "Government of Pakistan", a bordered badge, the hospital
 * name, a meta table (Period / Generated / …), the body (`children`), and signature + footer lines.
 * Every report (Financial, Emergency, Daily Closing, …) wraps its body in this so they all match.
 *
 * @param {Array<{label,value}>} meta - meta rows (rendered two-per-row in a bordered table)
 * @param {string[]} signatures - footer signature labels
 */
export const ReportSheet = ({
  title, subtitle = "Government of Pakistan", badge,
  settings: settingsOverride, meta = [], signatures = ["Accountant", "Medical Superintendent"],
  compact = false, children,
}) => {
  const { settings: ctx } = useSettings();
  const settings = settingsOverride || ctx;
  const s = compact
    ? { title: 13, badge: 10.5, sec: 8.5, lbl: 9.5, logo: 32, sig: 9, base: 10, cell: "4px 7px" }
    : { title: 17, badge: 12.5, sec: 9.5, lbl: 10.5, logo: 46, sig: 10.5, base: 11, cell: "6px 9px" };
  const fullPage = !compact;
  const mtd = { border: "1px solid #111", padding: s.cell, fontSize: s.base };
  const metaLabel = { ...mtd, fontWeight: 700, width: "18%", background: "#fafafa" };

  return (
    <div style={{
      fontFamily: SANS, color: "#111", width: "100%", maxWidth: "100%", margin: "0 auto",
      fontSize: s.base, lineHeight: 1.5,
      ...(fullPage ? { minHeight: "100%", display: "flex", flexDirection: "column" } : {}),
    }}>
      {/* Header */}
      <div style={{ flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={SLIP_LOGO_LEFT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ fontSize: s.title, fontWeight: 800, letterSpacing: "0.07em" }}>{title}</div>
            {subtitle && <div style={{ fontSize: s.sec, fontWeight: 600, color: "#333" }}>{subtitle}</div>}
          </div>
          <img src={SLIP_LOGO_RIGHT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
        </div>
        {(badge || settings?.clinicName) && (
          <div style={{ textAlign: "center", marginTop: 2 }}>
            {badge && <div style={{ display: "inline-block", border: "2px solid #111", padding: compact ? "0px 12px" : "2px 20px", fontSize: s.badge, fontWeight: 800, letterSpacing: "0.06em" }}>{badge}</div>}
            {settings?.clinicName && <div style={{ fontSize: s.lbl + 1, fontWeight: 700, marginTop: 3 }}>{settings.clinicName}</div>}
          </div>
        )}
        <div style={{ borderTop: "2px solid #111", margin: `${compact ? 6 : 9}px 0` }} />
        {meta.length > 0 && (
          <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: compact ? 6 : 9 }}>
            <tbody>
              {Array.from({ length: Math.ceil(meta.length / 2) }).map((_, i) => {
                const a = meta[i * 2], b = meta[i * 2 + 1];
                return (
                  <tr key={i}>
                    <td style={metaLabel}>{a?.label}</td>
                    <td style={mtd} colSpan={b ? 1 : 3}>{a?.value ?? ""}</td>
                    {b && <><td style={metaLabel}>{b.label}</td><td style={mtd}>{b.value ?? ""}</td></>}
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>

      {/* Body */}
      <div style={{ ...(fullPage ? { flex: 1 } : {}) }}>{children}</div>

      {/* Footer — signatures + hospital footer */}
      <div style={{ flexShrink: 0, marginTop: compact ? 12 : 22 }}>
        {signatures?.length > 0 && (
          <div style={{ display: "flex", justifyContent: "space-between", gap: 40, marginTop: compact ? 10 : 26 }}>
            {signatures.map((role) => (
              <div key={role} style={{ flex: 1, textAlign: "center" }}>
                <div style={{ borderTop: "1px solid #111", paddingTop: 3, fontSize: s.sig, fontWeight: 700 }}>{role}</div>
              </div>
            ))}
          </div>
        )}
        {settings?.receiptFooter && (
          <div style={{ fontSize: s.sec, textAlign: "center", fontWeight: 600, marginTop: compact ? 8 : 14, borderTop: "1.5px solid #111", paddingTop: 5 }}>
            {settings.receiptFooter}
          </div>
        )}
        <SlipBrandFooter compact={compact} />
      </div>
    </div>
  );
};
