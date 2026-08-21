import { ReportSheet, sheetStyles } from "../shared/ReportSheet";

const pkr = (n) => new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);
const num = (n) => new Intl.NumberFormat("en-PK").format(Number(n) || 0);
const PERIOD_BADGE = { daily: "DAILY REPORT", monthly: "MONTHLY REPORT", yearly: "YEARLY REPORT", custom: "PERIOD REPORT" };

/**
 * FINANCIAL / REVENUE REPORT — wraps its body in the shared ReportSheet (logos + government-form frame
 * + signatures), so it matches every other report. Body = summary + payment mix + net + breakdowns.
 */
export const ReportDocument = ({ report, expensesTotal = 0, settings, periodType = "custom", periodLabel = "", generatedBy = "", compact = false }) => {
  const totals = report?.totals || { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 };
  const refundsTotal = Number(totals.refunds) || 0;
  const net = (Number(totals.revenue) || 0) - refundsTotal - (Number(expensesTotal) || 0);
  const { th, td, numTd, sec } = sheetStyles(compact);
  const kpi = compact ? 13 : 16;
  const lbl = compact ? 8.5 : 9.5;

  const Breakdown = ({ title, rows, nameHead = "Name" }) => (
    <div style={{ marginTop: compact ? 8 : 12 }}>
      <div style={{ fontSize: sec, fontWeight: 800, letterSpacing: "0.04em", marginBottom: 3, textTransform: "uppercase" }}>{title}</div>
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
              <td style={numTd}>{num(r.count)}</td>
              <td style={numTd}>{pkr(r.total)}</td>
            </tr>
          )) : (
            <tr><td style={{ ...td, textAlign: "center", color: "#94a3b8" }} colSpan={4}>No records</td></tr>
          )}
        </tbody>
      </table>
    </div>
  );

  const Cell = ({ label, value, strong, accent }) => (
    <td style={{ border: "1px solid #111", padding: compact ? "6px 8px" : "9px 11px", verticalAlign: "top", width: "25%" }}>
      <div style={{ fontSize: lbl, fontWeight: 700, color: "#475569", textTransform: "uppercase", letterSpacing: "0.03em" }}>{label}</div>
      <div style={{ fontSize: strong ? kpi + 1 : kpi, fontWeight: strong ? 900 : 800, color: accent || "#111", fontVariantNumeric: "tabular-nums", marginTop: 1 }}>{value}</div>
    </td>
  );

  const meta = [
    { label: "Period", value: periodLabel || "—" },
    { label: "Generated", value: new Date().toLocaleString("en-PK", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }) },
    ...(generatedBy ? [{ label: "Prepared by", value: generatedBy }] : []),
  ];

  return (
    <ReportSheet title="FINANCIAL REPORT" badge={PERIOD_BADGE[periodType] || "REPORT"} settings={settings} meta={meta} compact={compact}>
      <div style={{ fontSize: sec, fontWeight: 800, letterSpacing: "0.04em", marginBottom: 3, textTransform: "uppercase" }}>Summary</div>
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
            <Cell label="Refunds" value={pkr(refundsTotal)} accent="#b45309" />
            <Cell label="Expenses" value={pkr(expensesTotal)} accent="#b45309" />
            <Cell label="Net (Rev − Ref − Exp)" value={pkr(net)} strong accent={net < 0 ? "#dc2626" : "#15803d"} />
            <Cell label="Avg / Visit" value={pkr(totals.visits ? totals.revenue / totals.visits : 0)} />
          </tr>
        </tbody>
      </table>

      <Breakdown title="Revenue by Category" rows={report?.byCategory} nameHead="Category" />
      <Breakdown title="Revenue by OPD Desk" rows={report?.byOpd} nameHead="OPD Desk" />
      <Breakdown title="Collections by Receptionist" rows={report?.byReceptionist} nameHead="Receptionist" />
    </ReportSheet>
  );
};
