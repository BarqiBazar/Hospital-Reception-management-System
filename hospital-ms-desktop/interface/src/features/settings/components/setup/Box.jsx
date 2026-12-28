/**
 * The one container this screen is built from — a titled card whose BODY is the only thing that
 * scrolls. Every list, every fee, every category uses it, so the screen is the same shape wherever
 * you are: a row of small boxes for the single-number desks, a row of tall boxes for the lists.
 */
/*
 * `h-full` is load-bearing. As a bare grid item the box did NOT stretch to its row — a 13-row list
 * measured 501px inside a 529px row while the 16-row list beside it filled it, so the two columns
 * ended at different heights and their footers sat on different lines. Pinning the box to its grid
 * area with height:100% makes the row the single source of the height, which is also what keeps the
 * list (and only the list) as the thing that scrolls.
 */
export const Box = ({ icon, tint, ink, title, sub, count, right, children, footer, style }) => (
  <div className="card p-0 overflow-hidden flex flex-col min-h-0 h-full" style={style}>
    <div className="flex items-center gap-2.5 px-3 py-2 shrink-0" style={{ borderBottom: "1px solid #eef2f6" }}>
      <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0"
        style={{ background: tint || "#eff6ff", color: ink || "#2563eb" }}>
        <i className={icon} />
      </span>
      <div className="min-w-0 flex-1">
        <div className="font-semibold text-sm leading-tight truncate">
          {title}
          {count != null && <span className="ml-1.5 text-xs font-semibold text-gray-400">({count})</span>}
        </div>
        {sub ? <div className="text-[11px] text-gray-500 truncate">{sub}</div> : null}
      </div>
      {right}
    </div>
    <div className="flex-1 min-h-0 overflow-y-auto">{children}</div>
    {footer}
  </div>
);

/** The row number, so a long list can be talked about over the phone. */
export const Num = ({ n }) => (
  <span className="flex items-center justify-center h-6 w-6 rounded-full text-[11px] font-bold shrink-0"
    style={{ background: "#f1f5f9", color: "#64748b" }}>{n}</span>
);

/**
 * The per-row save.
 *
 * It occupies its slot whether or not there is anything to save, so a row never changes width as you
 * type — a button that appears mid-edit shifts the number you are looking at. When the row is clean it
 * is simply invisible and inert.
 */
export const RowSave = ({ dirty, busy, onSave, title = "Save this row" }) => (
  <span className="shrink-0 flex justify-center" style={{ width: "1.9rem" }}>
    {dirty ? (
      <button type="button" onClick={onSave} disabled={busy} title={title}
        className="flex items-center justify-center rounded-lg transition-colors disabled:opacity-60"
        style={{ width: "1.7rem", height: "1.7rem", background: "#2563eb", color: "#fff" }}>
        <i className={busy ? "pi pi-spin pi-spinner" : "pi pi-check"} style={{ fontSize: "0.7rem" }} />
      </button>
    ) : null}
  </span>
);

export const BoxFooter = ({ children }) => (
  <div className="flex items-center justify-between gap-2 px-3 py-1.5 text-[11px] font-semibold shrink-0"
    style={{ borderTop: "1px solid #eef2f6", background: "#f8fafc" }}>{children}</div>
);
