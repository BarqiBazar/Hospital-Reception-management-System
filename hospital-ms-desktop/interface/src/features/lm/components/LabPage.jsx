import { Button } from "primereact/button";
import { Tag } from "primereact/tag";

/**
 * The shared frame of every technician screen, so the pages cannot drift apart again:
 *  - LabPage        the page padding and vertical rhythm
 *  - LabPageHeader  icon + Title Case title, one-line help text, and the page's actions on the right
 *  - RefreshButton  THE refresh control (same look and size on every page)
 */
export const LabPage = ({ children, className = "" }) => <div className={`space-y-4 ${className}`}>{children}</div>;

export const LabPageHeader = ({ icon, title, subtitle, children }) => (
  <div className="flex flex-wrap items-end justify-between gap-3">
    <div>
      <h2 className="text-xl font-semibold text-gray-800 m-0 flex items-center gap-2">{icon ? <i className={`pi ${icon}`} style={{ color: "#2563eb" }} aria-hidden="true" /> : null}{title}</h2>
      {subtitle ? <p className="text-sm text-gray-500 m-0 mt-1">{subtitle}</p> : null}
    </div>
    {children ? <div className="flex flex-wrap items-center gap-2">{children}</div> : null}
  </div>
);

export const RefreshButton = ({ onClick, loading = false }) => (
  <Button icon="pi pi-refresh" label="Refresh" size="small" outlined onClick={onClick} loading={loading} data-testid="lab-refresh" />
);

/** The toggle tabs used by Results (search by order / patient / token) and Reports (waiting / approved): one look. `value` may be null (nothing active). */
export const LabTabs = ({ tabs, value, onChange, label, testId, children }) => (
  <div role="tablist" aria-label={label} className="flex flex-wrap gap-2" data-testid={testId}>
    {tabs.map((t) => {
      const on = value === t.value;
      return (
        <button key={t.value} type="button" role="tab" aria-selected={on} data-testid={`tab-${t.value}`} onClick={() => onChange(t.value)}
          className={`px-4 py-2 rounded-lg border text-sm font-semibold ${on ? "bg-blue-600 text-white border-blue-600" : "bg-white text-gray-700 border-gray-300 hover:bg-gray-50"}`}>
          {t.label}{t.count !== undefined && t.count !== null ? <span className={`ml-2 px-2 py-0.5 rounded-full text-xs ${on ? "bg-white text-blue-700" : "bg-gray-100 text-gray-700"}`}>{t.count}</span> : null}
        </button>
      );
    })}
    {children}
  </div>
);

/**
 * The look of the reception screens (Patients, Transactions), for every laboratory list: a white `card` holding ONE PrimeReact table
 * whose header carries the title, the page actions and search on the first row and the filters and the count on the second;
 * gridlines, an S. No column, round outlined icon buttons for row actions, and a paginator with a page-size dropdown.
 * Use:  <div className="card"><DataTable value={withSerial(rows)} header={<LabTableHeader .../>} {...TABLE_PROPS}> ...
 */
export const TABLE_PROPS = { className: "lab-dt", showGridlines: true, paginator: true, rows: 10, rowsPerPageOptions: [10, 25, 50] };

/** Rows with a running number (_sn, 1-based over the whole list) for the "S. No" column, so it keeps counting across pages. */
export const withSerial = (rows) => (rows || []).map((r, i) => ({ ...r, _sn: i + 1 }));

export const LabTableHeader = ({ title, subtitle, actions, filters, count, countLabel = "Total" }) => (
  <div className="flex flex-col gap-2">
    <div className="flex justify-between items-center flex-wrap gap-2">
      <div>
        <span className="m-0 text-xl font-semibold">{title}</span>
        {subtitle ? <div className="text-xs text-gray-500 font-normal mt-1">{subtitle}</div> : null}
      </div>
      {actions ? <div className="flex items-center gap-2 flex-wrap">{actions}</div> : null}
    </div>
    {filters || count !== undefined ? (
      <div className="flex items-center gap-2 flex-wrap">
        {filters}
        {count !== undefined ? <span className="m-0 text-sm text-gray-500 ml-auto">{countLabel}: <strong>{count}</strong></span> : null}
      </div>
    ) : null}
  </div>
);

/** A round, outlined icon button for a table row (same as the reception tables). */
export const IconAction = ({ icon, tip, severity = "info", onClick, disabled, size, solid = false, testId }) => (
  <Button icon={`pi ${icon}`} severity={severity} outlined={!solid} rounded size={size} tooltip={tip} tooltipOptions={{ position: "bottom" }} aria-label={tip}
    onClick={(e) => { e.stopPropagation(); onClick && onClick(e); }} disabled={disabled} data-testid={testId} />
);

/** A status chip; same component everywhere so every status looks alike. */
export const StatusTag = ({ label, severity }) => <Tag value={label} severity={severity} />;

/** The attributes ordered on one test line as small chips: the first few, then "+N more" (the full list is the tooltip), so a 15-attribute test cannot make a table row tall. */
export const AttributeChips = ({ attributes, max = 4, emptyText = "" }) => {
  const list = (attributes || []).filter((a) => !/^comments?$/i.test(String(a.name || a.code || "").trim()));
  if (!list.length) return emptyText ? <div className="text-xs text-gray-400 mt-1">{emptyText}</div> : null;
  const shown = list.slice(0, max); const more = list.length - shown.length;
  const chip = "text-xs px-1.5 py-0.5 rounded bg-blue-50 text-blue-800 border border-blue-100";
  return (
    <div className="flex flex-wrap gap-1 mt-1" data-testid="row-attributes" title={list.map((a) => a.name || a.code).join(", ")}>
      {shown.map((a) => <span key={a.code} className={chip}>{a.name}</span>)}
      {more > 0 ? <span className={`${chip} bg-gray-50 text-gray-600 border-gray-200`}>+{more} more</span> : null}
    </div>
  );
};
