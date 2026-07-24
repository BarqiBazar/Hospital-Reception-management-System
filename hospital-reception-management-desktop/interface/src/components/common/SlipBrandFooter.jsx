/**
 * SlipBrandFooter — the DoonKhav (Pvt) Ltd business footer stamped under EVERY printed slip & receipt.
 *
 * Styling is INLINE only: slips are cloned into an offscreen print window that has no Tailwind, so
 * class names would not apply. On screen the link opens the site via the Electron bridge; on paper it
 * simply prints the URL (a "button" is inert on a printed page, so it degrades to a labelled URL pill).
 */
const DOONKHAV_URL = "https://doonkhav.com/";

export const SlipBrandFooter = ({ mono = false, compact = false }) => {
  const openSite = (e) => {
    if (window?.electronAPI?.openExternal) {
      e.preventDefault();
      window.electronAPI.openExternal(DOONKHAV_URL);
    }
  };
  const fs = compact ? 8.5 : 9.5;
  return (
    <div style={{
      textAlign: "center",
      marginTop: compact ? 5 : 8,
      fontFamily: mono ? '"Consolas","Courier New",monospace' : "'Segoe UI','Arial',sans-serif",
    }}>
      <div style={{ borderTop: "1px dashed #94a3b8", marginBottom: compact ? 4 : 6 }} />
      <div style={{ fontSize: fs + 1.5, fontWeight: 800, letterSpacing: "0.04em", color: "#0f172a" }}>DoonKhav (Pvt) Ltd</div>
      <div style={{ fontSize: fs - 0.5, color: "#64748b" }}>Healthcare Management Solutions</div>
      <a
        href={DOONKHAV_URL}
        onClick={openSite}
        style={{
          display: "inline-block", marginTop: 3, padding: "2px 12px",
          border: "1px solid #0f766e", borderRadius: 999,
          fontSize: fs, fontWeight: 700, color: "#0f766e", textDecoration: "none",
        }}
      >
        doonkhav.com
      </a>
    </div>
  );
};

export default SlipBrandFooter;
