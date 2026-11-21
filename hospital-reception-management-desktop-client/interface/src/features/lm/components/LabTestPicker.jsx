import { useMemo, useState } from "react";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { allAttributeIds, buildGroups, filterRows, groupNames, subgroupNames, UNGROUPED } from "../utils/registrationCatalogue";
import { chargeForRow } from "../utils/labCharge";
import { AttributeChargeSummary } from "./AttributeChargeSummary";
import "./LabTestPicker.css";

/**
 * Laboratory test picker for Patient Registration: Group -> Subgroup -> Test -> Price, with search (name or code), group and
 * subgroup filters, expand / collapse and multi-select. It only displays the catalogue it is given (the laboratory configuration
 * joined with Hospital Setup prices) and reports toggles; billing is priced again on the server.
 *
 * props: rows (catalogue rows), selected (array of test names), onToggle(name), priceCell(row, amount) -> node, maxHeight,
 *   selectedAttrs ({ [test name]: [attribute id] }), onSetAttrs(name, ids)
 *
 * A test billed by field (`row.pricing === "attributes"`: each priced template field is an attribute) starts with EVERY field ticked
 * when it is picked; its list of fields (chevron) has one checkbox per field with its own price to untick what the doctor did not
 * advise. The test counts as selected while at least one field is ticked. `amount` is then the sum of the ticked fields (or the
 * Administrator's minimum for the test when that is higher).
 *
 * Styling lives in LabTestPicker.css (`ltp-` classes). The search field positions its own icons: PrimeReact 10 no longer ships the
 * old `.p-input-icon-left` wrapper styles, which is why the icon used to sit on top of the placeholder.
 */

/** Smoothly animated region; when closed it is hidden from the tab order and from screen readers. */
const Collapse = ({ open, id, children }) => (
  <div id={id} className={`ltp-collapse${open ? "" : " is-closed"}`} aria-hidden={!open}>
    <div className="ltp-collapse-inner">{children}</div>
  </div>
);

const money = (n) => Number(n || 0).toLocaleString("en-PK", { maximumFractionDigits: 2 });

export const LabTestPicker = ({ rows, selected = [], onToggle, priceCell, maxHeight = "18rem", selectedAttrs = {}, onSetAttrs }) => {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [subgroup, setSubgroup] = useState("");
  const [closed, setClosed] = useState(() => new Set());       // collapsed keys; everything starts expanded
  const [openTests, setOpenTests] = useState(() => new Set());  // attribute tests whose attribute list is open (starts closed)
  const searching = query.trim() !== "";

  const shown = useMemo(() => filterRows(rows, { query, group, subgroup }), [rows, query, group, subgroup]);
  const tree = useMemo(() => buildGroups(shown), [shown]);
  const sel = useMemo(() => new Set(selected), [selected]);
  const allKeys = useMemo(() => tree.flatMap((g) => [`g:${g.group}`, ...g.subgroups.filter((s) => s.subgroup).map((s) => `s:${g.group}|${s.subgroup}`)]), [tree]);
  const toggleOpen = (key) => setClosed((c) => { const n = new Set(c); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const setAll = (collapse) => setClosed(collapse ? new Set(allKeys) : new Set());
  // While searching every match is shown, so expand / collapse is paused until the search is cleared.
  const isOpen = (key) => searching || !closed.has(key);
  const anyClosed = allKeys.some((k) => closed.has(k));
  const allClosed = allKeys.length > 0 && allKeys.every((k) => closed.has(k));

  const groupOpts = [{ label: "All groups", value: "" }, ...groupNames(rows).map((g) => ({ label: g, value: g }))];
  const subOpts = [{ label: "All subgroups", value: "" }, ...subgroupNames(rows, group).map((g) => ({ label: g, value: g }))];
  const selectedIn = (tests) => tests.reduce((n, t) => n + (sel.has(t.name) ? 1 : 0), 0);
  const toggleTestOpen = (name) => setOpenTests((c) => { const n = new Set(c); if (n.has(name)) n.delete(name); else n.add(name); return n; });
  const domId = (key) => `ltp-${key.replace(/[^A-Za-z0-9_-]/g, "_")}`;

  /**
   * A test billed by field (each priced template field is an "attribute"): picking the test ticks EVERY field, the receptionist unticks
   * the ones the doctor did not advise, and the price follows the ticked fields. The row is a toggle for the whole test; a separate
   * chevron button opens the list of fields (a button cannot contain another button).
   */
  const attrTestRow = (t, inSub) => {
    const allIds = allAttributeIds(t);
    const ids = selectedAttrs[t.name] || []; const chosen = new Set(ids);
    const on = ids.length > 0; const off = t.selectable === false;
    const open = searching || openTests.has(t.name);
    // What the patient pays for this test: the ticked fields, or the Administrator's minimum for the test when that is higher.
    const charge = chargeForRow(t, ids);
    const sum = charge.finalPrice;
    const full = chargeForRow(t, allIds).finalPrice;       // the price with every field ticked (what picking the test will cost)
    const domKey = domId(`t:${t.name}`);
    const setIds = (next) => onSetAttrs && onSetAttrs(t.name, next);
    const showFields = () => setOpenTests((c) => (c.has(t.name) ? c : new Set(c).add(t.name)));
    const toggleWhole = () => { if (on) setIds([]); else { setIds(allIds); showFields(); } };
    const toggleFields = () => { const opening = !openTests.has(t.name); toggleTestOpen(t.name); if (opening) setTimeout(() => { const el = document.getElementById(domKey); if (el && el.scrollIntoView) el.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, 260); };
    return (
      <div key={t.id || t.name}>
        <div className={`ltp-row-wrap${on ? " is-on" : ""}`}>
          <button type="button" disabled={off && !on} onClick={toggleWhole} aria-pressed={on}
            className={`ltp-row ltp-row-attrs${inSub ? " in-sub" : ""}${on ? " is-on" : ""}`} title={t.name}>
            <span className="ltp-check" aria-hidden="true">{on && <i className="pi pi-check" />}</span>
            <span className="ltp-name">
              <span className="ltp-name-text">{t.name}</span>
              <span className="ltp-meta">
                {t.code ? <span className="ltp-code">{t.code}</span> : null}
                <span className="ltp-code">{on ? `${ids.length} of ${t.attributes.length} fields` : `${t.attributes.length} fields`}</span>
                {Number(t.minPercent) > 0 ? <span className="ltp-code" title="Minimum price set by the Administrator">min {t.minPercent}%</span> : null}
                {off ? <span className="ltp-inactive">Inactive</span> : null}
              </span>
            </span>
            <span className="ltp-price">{on ? (priceCell ? priceCell(t, sum) : money(sum)) : <span className="ltp-hint">{priceCell ? priceCell(t, full) : money(full)}</span>}</span>
          </button>
          <button type="button" className="ltp-expand" onClick={toggleFields} aria-expanded={open} aria-controls={domKey} aria-label={`${open ? "Hide" : "Show"} the fields of ${t.name}`} title={open ? "Hide the fields" : "Show the fields"}>
            <i className={`pi pi-chevron-right ltp-chevron${open ? " is-open" : ""}`} aria-hidden="true" />
          </button>
        </div>
        <Collapse open={open} id={domKey}>
          <div className={`ltp-attrs${inSub ? " in-sub" : ""}`}>
            <div className="ltp-attr-actions">
              <button type="button" className="ltp-link" onClick={() => setIds(allIds)} disabled={ids.length === t.attributes.length}>Select all</button>
              <button type="button" className="ltp-link" onClick={() => setIds([])} disabled={!on}>Clear</button>
            </div>
            {t.attributes.map((a) => (
              <label key={a.id} className={`ltp-attr${chosen.has(a.id) ? " is-on" : ""}`}>
                <input type="checkbox" checked={chosen.has(a.id)} disabled={off && !on}
                  onChange={() => setIds(chosen.has(a.id) ? ids.filter((x) => x !== a.id) : [...ids, a.id])} aria-label={`${t.name}: ${a.name}`} />
                <span className="ltp-attr-name">{a.name}</span>
                <span className="ltp-attr-price">{money(a.price)}</span>
              </label>
            ))}
            {on && <AttributeChargeSummary charge={charge} showAttributes={false} />}
          </div>
        </Collapse>
      </div>
    );
  };

  const testRow = (t, inSub) => {
    if (t.pricing === "attributes" && Array.isArray(t.attributes) && t.attributes.length) return attrTestRow(t, inSub);
    const on = sel.has(t.name); const off = t.selectable === false;
    return (
      <button key={t.id || t.name} type="button" disabled={off && !on} onClick={() => onToggle(t.name)} aria-pressed={on}
        className={`ltp-row${inSub ? " in-sub" : ""}${on ? " is-on" : ""}`} title={t.name}>
        <span className="ltp-check" aria-hidden="true">{on && <i className="pi pi-check" />}</span>
        <span className="ltp-name">
          <span className="ltp-name-text">{t.name}</span>
          {(t.code || off) && (
            <span className="ltp-meta">
              {t.code ? <span className="ltp-code">{t.code}</span> : null}
              {off ? <span className="ltp-inactive">Inactive</span> : null}
            </span>
          )}
        </span>
        <span className="ltp-price">{priceCell ? priceCell(t) : Number(t.price).toLocaleString("en-PK")}</span>
      </button>
    );
  };

  return (
    <div className="ltp">
      <div className="ltp-toolbar">
        <div className="ltp-filters">
          <div className="ltp-search">
            <i className="pi pi-search ltp-search-icon" aria-hidden="true" />
            <InputText value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={(e) => { if (e.key === "Escape" && query) { e.preventDefault(); setQuery(""); } }}
              placeholder="Search by test name or code" aria-label="Search tests by name or code" className="ltp-search-input" />
            {query && (
              <button type="button" className="ltp-clear" onClick={() => setQuery("")} aria-label="Clear search" title="Clear search">
                <i className="pi pi-times" />
              </button>
            )}
          </div>
          <Dropdown value={group} options={groupOpts} onChange={(e) => { setGroup(e.value); setSubgroup(""); }} className="ltp-select"
            placeholder="All groups" ariaLabel="Filter by group" />
          <Dropdown value={subgroup} options={subOpts} onChange={(e) => setSubgroup(e.value)} className="ltp-select"
            placeholder="All subgroups" ariaLabel="Filter by subgroup" disabled={subOpts.length <= 1} />
        </div>
        <div className="ltp-actions">
          <div className="ltp-action-group">
            <button type="button" className="ltp-btn" onClick={() => setAll(false)} disabled={searching || !anyClosed}
              title={searching ? "Clear the search to expand or collapse groups" : "Expand all groups"}>
              <i className="pi pi-angle-double-down" aria-hidden="true" />Expand all
            </button>
            <button type="button" className="ltp-btn" onClick={() => setAll(true)} disabled={searching || allClosed || allKeys.length === 0}
              title={searching ? "Clear the search to expand or collapse groups" : "Collapse all groups"}>
              <i className="pi pi-angle-double-up" aria-hidden="true" />Collapse all
            </button>
          </div>
          <span className={`ltp-count${sel.size ? " is-active" : ""}`} aria-live="polite">
            <i className={`pi ${sel.size ? "pi-check-circle" : "pi-list"}`} aria-hidden="true" />
            {sel.size} {sel.size === 1 ? "test" : "tests"} selected
          </span>
        </div>
      </div>
      <div className="ltp-list" style={{ maxHeight }}>
        {rows.length === 0 ? <div className="ltp-empty">No tests configured. The Super Admin adds them in Laboratory → Configuration.</div>
          : tree.length === 0 ? <div className="ltp-empty">No tests match the search or filter.</div>
          : tree.map((g) => {
            const gk = `g:${g.group}`; const gOpen = isOpen(gk);
            const gSel = selectedIn(g.subgroups.flatMap((s) => s.tests));
            return (
              <div key={g.group}>
                <button type="button" onClick={() => toggleOpen(gk)} aria-expanded={gOpen} aria-controls={domId(gk)}
                  className={`ltp-head ltp-head-group${g.group === UNGROUPED ? " is-ungrouped" : ""}`}>
                  <i className={`pi pi-chevron-right ltp-chevron${gOpen ? " is-open" : ""}`} aria-hidden="true" />
                  <span className="ltp-head-label">{g.group}</span>
                  <span className={`ltp-badge${gSel ? " is-active" : ""}`} title={`${gSel} of ${g.count} selected`}>{gSel ? `${gSel}/${g.count}` : g.count}</span>
                </button>
                <Collapse open={gOpen} id={domId(gk)}>
                  {g.subgroups.map((s) => {
                    if (!s.subgroup) return <div key={`${gk}|`}>{s.tests.map((t) => testRow(t, false))}</div>;
                    const sk = `s:${g.group}|${s.subgroup}`; const sOpen = isOpen(sk);
                    const sSel = selectedIn(s.tests);
                    return (
                      <div key={sk}>
                        <button type="button" onClick={() => toggleOpen(sk)} aria-expanded={sOpen} aria-controls={domId(sk)} className="ltp-head ltp-head-sub">
                          <i className={`pi pi-chevron-right ltp-chevron${sOpen ? " is-open" : ""}`} aria-hidden="true" />
                          <span className="ltp-head-label">{s.subgroup}</span>
                          <span className={`ltp-badge${sSel ? " is-active" : ""}`} title={`${sSel} of ${s.tests.length} selected`}>{sSel ? `${sSel}/${s.tests.length}` : s.tests.length}</span>
                        </button>
                        <Collapse open={sOpen} id={domId(sk)}>{s.tests.map((t) => testRow(t, true))}</Collapse>
                      </div>
                    );
                  })}
                </Collapse>
              </div>
            );
          })}
      </div>
    </div>
  );
};
