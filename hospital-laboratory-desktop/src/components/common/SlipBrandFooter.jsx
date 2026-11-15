/**
 * SlipBrandFooter — the DoonKhav Technologies business footer stamped under EVERY printed slip.
 *
 * Styling is INLINE only: slips are cloned into an offscreen print window that has no Tailwind, so
 * class names would not apply. On screen the link opens the site via the Electron bridge; on paper it
 * simply prints the URL (a "button" is inert on a printed page, so it degrades to a labelled URL pill).
 */
export const DOONKHAV_URL = "https://doonkhav.com/";
// The vendor identity, in ONE place. It is printed on the thermal slips too (see escposSlips), and
// two copies of a company name drift the moment one of them is edited.
export const DOONKHAV_NAME = "DoonKhav Technologies";
export const DOONKHAV_PHONE = "0316-9284259";

export const SlipBrandFooter = ({ mono = false, compact = false, oneLine = false }) => {
  const openSite = (e) => {
    if (window?.electronAPI?.openExternal) {
      e.preventDefault();
      window.electronAPI.openExternal(DOONKHAV_URL);
    }
  };
  const fs = compact ? 8.5 : 9.5;

  // Thermal slips use the ONE-LINE variant: roll length is the scarce resource, and four lines of
  // vendor branding at the bottom of every ticket is length the doctor could be writing on instead.
  if (oneLine) {
    return (
      <div style={{
        textAlign: "center",
        marginTop: 4,
        paddingTop: 3,
        borderTop: "1px dashed #999",
        fontFamily: mono ? '"Consolas","Courier New",monospace' : "'Segoe UI','Arial',sans-serif",
        fontSize: compact ? 6.5 : 7,
        color: "#333",
        lineHeight: 1.2,
        whiteSpace: "nowrap",
      }}>
        <span>Powered by </span>
        <span style={{ fontWeight: 700 }}>{DOONKHAV_NAME}</span>
        <span> · </span>
        <span>{DOONKHAV_PHONE}</span>
        <span> · </span>
        <a href={DOONKHAV_URL} onClick={openSite} style={{ color: "inherit", textDecoration: "none" }}>doonkhav.com</a>
      </div>
    );
  }

  return (
    <div style={{
      textAlign: "center",
      marginTop: compact ? 5 : 8,
      fontFamily: mono ? '"Consolas","Courier New",monospace' : "'Segoe UI','Arial',sans-serif",
    }}>
      <div style={{ borderTop: "1px dashed #94a3b8", marginBottom: compact ? 4 : 6 }} />
      <div style={{ fontSize: fs + 1.5, fontWeight: 800, letterSpacing: "0.04em", color: "#0f172a" }}>{DOONKHAV_NAME}</div>
      <div style={{ fontSize: fs, color: "#334155" }}>{DOONKHAV_PHONE}</div>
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
