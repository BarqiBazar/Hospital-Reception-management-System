import { QRCodeSVG } from "qrcode.react";

/**
 * The report code on the "View" receipt (that receipt never carried a patient ID code, so this is its only QR). The
 * patient scans it with their phone; it opens only when payment is complete and every report is released. The slips put
 * the same link in their existing QR place instead (utils/labReceiptQr).
 *
 * Inline styles only and no hooks.
 */
export const ReportQr = ({ url, size = 120, fontSize = 9, caption = "Scan with your phone for your report", note = "Opens after payment, when your report is ready", style }) => (
  <div style={{ textAlign: "center", lineHeight: 1.2, ...style }}>
    <div style={{ fontSize, fontWeight: 800, textTransform: "uppercase", letterSpacing: "0.04em", marginBottom: 3 }}>{caption}</div>
    <div style={{ lineHeight: 0 }}>
      {/* Centred explicitly (the app's stylesheet makes an svg a block), with the standard 4-module quiet zone. */}
      <QRCodeSVG value={url} size={size} level="M" marginSize={4} style={{ display: "block", margin: "0 auto" }} />
    </div>
    {note ? <div style={{ fontSize: fontSize - 1, marginTop: 3 }}>{note}</div> : null}
  </div>
);

export default ReportQr;
