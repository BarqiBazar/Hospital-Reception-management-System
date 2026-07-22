import { useSettings } from "@/hooks/useSettings";
import { SLIP_LOGO_LEFT, SLIP_LOGO_RIGHT } from "@/assets/slipLogos";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const SANS = "'Segoe UI','Arial','Helvetica',sans-serif";

const PERIOD_BADGE = { daily: "DAILY REPORT", monthly: "MONTHLY REPORT", yearly: "YEARLY REPORT", custom: "PERIOD REPORT" };

/**
 * FINANCIAL / REVENUE REPORT — government-form style, matching the OPD Out-Door Patient Ticket & Lab
 * slip (logos, black borders, SANS, full A4). Renders the aggregated fee report + expenses into a
 * printable document: summary + payment mix + net, then breakdowns by category / OPD / receptionist.
 * `compact` shrinks it for the on-screen preview; the print copy uses the full size.
 */
export const ReportDocument = ({ report, expensesTotal = 0, settings: settingsOverride, periodType = "custom", periodLabel = "", generatedBy = "", compact = false }) => {
  const { settings: ctxSettings } = useSettings();
  const settings = settingsOverride || ctxSettings;

  const s = compact
    ? { base: 10, line: 1.4, title: 13, badge: 10.5, sec: 8.5, kpi: 13, lbl: 8.5, logo: 32, cell: "4px 7px", sig: 9 }
    : { base: 11, line: 1.5, title: 17, badge: 12.5, sec: 9.5, kpi: 16, lbl: 9.5, logo: 46, cell: "6px 9px", sig: 10.5 };

  const totals = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const net = (Number(totals.revenue) || 0) - (Number(expensesTotal) || 0);
  const fullPage = !compact;

  const th = { border: "1px solid #111", padding: s.cell, fontSize: s.sec, fontWeight: 700, background: "#f1f5f9", textAlign: "left" };
  const td = { border: "1px solid #111", padding: s.cell, fontSize: s.base };
  const num_td = { ...td, textAlign: "right", fontVariantNumeric: "tabular-nums" };

  // A titled breakdown table (Name | Visits | Amount).
  const Breakdown = ({ title, rows, nameHead = "Name" }) => (
    <div style={{ marginTop: compact ? 8 : 12 }}>
      <div style={{ fontSize: s.sec, fontWeight: 800, letterSpacing: "0.04em", marginBottom: 3, textTransform: "uppercase" }}>{title}</div>
      <table style={{ width: "100%", borderCollapse: "collapse" }}>
        <thead>
          <tr>
            <th style={{ ...th, width: 28, textAlign: "center" }}>#</th>
            <th style={th}>{nameHead}</th>
            <th style={{ ...th, textAlign: "right", width: 80 }}>Visits</th>
            <th style={{ ...th, textAlign: "right", width: 130 }}>Amount</th>
          </tr>
        </thead>
        <tbody>
          {rows && rows.length ? rows.map((r, i) => (
            <tr key={r.key || i}>
              <td style={{ ...td, textAlign: "center" }}>{i + 1}</td>
              <td style={td}>{r.name || "—"}</td>
              <td style={num_td}>{num(r.count)}</td>
              <td style={num_td}>{pkr(r.total)}</td>
            </tr>
          )) : (
            <tr><td style={{ ...td, textAlign: "center", color: "#94a3b8" }} colSpan={4}>No records</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );

  // A summary KPI cell.
  const Cell = ({ label, value, strong, accent }) => (
    <td style={{ border: "1px solid #111", padding: compact ? "6px 8px" : "9px 11px", verticalAlign: "top", width: "25%" }}>
      <div style={{ fontSize: s.lbl, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.03em" }}>{label}</div>
      <div style={{ fontSize: strong ? s.kpi + 1 : s.kpi, fontWeight: strong ? 900 : 800, color: accent || "#111", fontVariantNumeric: "tabular-nums", marginTop: 1 }}>{value}</div>
    </td>
  );

  return (
    <div style={{
      fontFamily: SANS, color: "#111", width: "100%", maxWidth: "100%", margin: "0 auto",
      fontSize: s.base, lineHeight: s.line,
      ...(fullPage ? { minHeight: "100%", display: "flex", flexDirection: "column" } : {}),
    }}>
      {/* HEADER */}
      <div style={{ flexShrink: 0 }}>
        <div style={{ display: "flex", alignItems: "center", gap: 10 }}>
          <img src={SLIP_LOGO_LEFT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
          <div style={{ flex: 1, textAlign: "center" }}>
            <div style={{ fontSize: s.title, fontWeight: 800, letterSpacing: "0.08em" }}>FINANCIAL REPORT</div>
            <div style={{ fontSize: s.sec, fontWeight: 600, color: "#333" }}>Government of Pakistan</div>
          </div>
          <img src={SLIP_LOGO_RIGHT} alt="" style={{ height: s.logo, width: "auto", objectFit: "contain" }} />
        </div>
        <div style={{ textAlign: "center", marginTop: 2 }}>
          <div style={{ display: "inline-block", border: "2px solid #111", padding: compact ? "0px 12px" : "2px 20px", fontSize: s.badge, fontWeight: 800, letterSpacing: "0.06em" }}>
            {PERIOD_BADGE[periodType] || "REPORT"}
          </div>
          {settings?.clinicName ? <div style={{ fontSize: s.lbl + 1, fontWeight: 700, marginTop: 3 }}>{settings.clinicName}</div> : null}
        </div>
        <div style={{ borderTop: "2px solid #111", margin: `${compact ? 6 : 9}px 0` }} />

        {/* META */}
        <table style={{ width: "100%", borderCollapse: "collapse", marginBottom: compact ? 6 : 9 }}>
          <tbody>
            <tr>
              <td style={{ ...td, fontWeight: 700, width: "18%", background: "#fafafa" }}>Period</td>
              <td style={td}>{periodLabel || "—"}</td>
              <td style={{ ...td, fontWeight: 700, width: "18%", background: "#fafafa" }}>Generated</td>
              <td style={td}>{new Date().toLocaleString("en-PK", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" })}</td>
            </tr>
            {generatedBy ? (
              <tr>
                <td style={{ ...td, fontWeight: 700, background: "#fafafa" }}>Prepared by</td>
                <td style={td} colSpan={3}>{generatedBy}</td>
              </tr>
            ) : null}
          </tbody>
        </table>
      </div>

      {/* BODY */}
      <div style={{ ...(fullPage ? { flex: 1 } : {}) }}>
        {/* SUMMARY */}
        <div style={{ fontSize: s.sec, fontWeight: 800, letterSpacing: "0.04em", marginBottom: 3, textTransform: "uppercase" }}>Summary</div>
        <table style={{ width: "100%", borderCollapse: "collapse" }}>
          <tbody>
            <tr>
              <Cell label="Collected Revenue" value={pkr(totals.revenue)} accent="#15803d" />
              <Cell label="Cash" value={pkr(totals.cash)} />
              <Cell label="Bank / Digital" value={pkr(totals.digital)} />
              <Cell label="Total Visits" value={num(totals.visits)} />
            </tr>
            <tr>
              <Cell label="Health Card (program)" value={pkr(totals.program)} />
              <Cell label="Expenses" value={pkr(expensesTotal)} accent="#b45309" />
              <Cell label="Net (Revenue − Expenses)" value={pkr(net)} strong accent={net < 0 ? "#dc2626" : "#15803d"} />
              <Cell label="Avg / Visit" value={pkr(totals.visits ? totals.revenue / totals.visits : 0)} />
            </tr>
          </tbody>
        </table>

        {/* BREAKDOWNS */}
        <Breakdown title="Revenue by Category" rows={report?.byCategory} nameHead="Category" />
        <Breakdown title="Revenue by OPD Desk" rows={report?.byOpd} nameHead="OPD Desk" />
        <Breakdown title="Collections by Receptionist" rows={report?.byReceptionist} nameHead="Receptionist" />
      </div>

      {/* FOOTER — signatures */}
      <div style={{ flexShrink: 0, marginTop: compact ? 12 : 22 }}>
        <div style={{ display: "flex", justifyContent: "space-between", gap: 40, marginTop: compact ? 10 : 26 }}>
          {["Accountant", "Medical Superintendent"].map((role) => (
            <div key={role} style={{ flex: 1, textAlign: "center" }}>
              <div style={{ borderTop: "1px solid #111", paddingTop: 3, fontSize: s.sig, fontWeight: 700 }}>{role}</div>
            </div>
          ))}
        </div>
        {settings?.receiptFooter ? (
          <div style={{ fontSize: s.sec, textAlign: "center", fontWeight: 600, marginTop: compact ? 8 : 14, borderTop: "1.5px solid #111", paddingTop: 5 }}>
            {settings.receiptFooter}
          </div>
        ) : null}
      </div>
    </div>
  );
};
