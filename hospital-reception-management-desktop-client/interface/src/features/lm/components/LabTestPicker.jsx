import { useMemo, useState } from "react";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { buildGroups, filterRows, groupNames, subgroupNames, UNGROUPED } from "../utils/registrationCatalogue";

/**
 * Laboratory test picker for Patient Registration: Group -> Subgroup -> Test -> Price, with search (name or code), group and
 * subgroup filters, expand / collapse and multi-select. It only displays the catalogue it is given (the laboratory configuration
 * joined with Hospital Setup prices) and reports toggles; billing is priced again on the server.
 *
 * props: rows (catalogue rows), selected (array of test names), onToggle(name), priceCell(row) -> node, maxHeight
 */
export const LabTestPicker = ({ rows, selected = [], onToggle, priceCell, maxHeight = "18rem" }) => {
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [subgroup, setSubgroup] = useState("");
  const [closed, setClosed] = useState(() => new Set());       // collapsed keys; everything starts expanded
  const searching = query.trim() !== "";

  const shown = useMemo(() => filterRows(rows, { query, group, subgroup }), [rows, query, group, subgroup]);
  const tree = useMemo(() => buildGroups(shown), [shown]);
  const sel = useMemo(() => new Set(selected), [selected]);
  const toggleOpen = (key) => setClosed((c) => { const n = new Set(c); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  const setAll = (collapse) => setClosed(collapse ? new Set(tree.flatMap((g) => [`g:${g.group}`, ...g.subgroups.map((s) => `s:${g.group}|${s.subgroup}`)])) : new Set());
  const isOpen = (key) => searching || !closed.has(key);

  const groupOpts = [{ label: "All groups", value: "" }, ...groupNames(rows).map((g) => ({ label: g, value: g }))];
  const subOpts = [{ label: "All subgroups", value: "" }, ...subgroupNames(rows, group).map((g) => ({ label: g, value: g }))];

  return (
    <div className="rounded-lg border overflow-hidden" style={{ borderColor: "#cbd5e1" }}>
      <div className="p-2 flex flex-wrap items-center gap-2" style={{ borderBottom: "1px solid #eef2f6", background: "#f8fafc" }}>
        <span className="p-input-icon-left flex-1" style={{ minWidth: "10rem" }}>
          <i className="pi pi-search" />
          <InputText value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search by test name or code…" className="w-full" />
        </span>
        <Dropdown value={group} options={groupOpts} onChange={(e) => { setGroup(e.value); setSubgroup(""); }} className="w-44" />
        <Dropdown value={subgroup} options={subOpts} onChange={(e) => setSubgroup(e.value)} className="w-44" />
        <button type="button" className="text-xs text-blue-700 underline" onClick={() => setAll(false)}>Expand all</button>
        <button type="button" className="text-xs text-blue-700 underline" onClick={() => setAll(true)}>Collapse all</button>
        <span className="text-xs font-semibold text-gray-500 whitespace-nowrap">{sel.size} selected</span>
      </div>
      <div className="overflow-y-auto" style={{ maxHeight }}>
        {rows.length === 0 ? <div className="p-3 text-sm text-gray-400">No tests configured. The Super Admin adds them in Laboratory → Configuration.</div>
          : tree.length === 0 ? <div className="p-3 text-sm text-gray-400">No tests match the search or filter.</div>
          : tree.map((g) => {
            const gk = `g:${g.group}`;
            return (
              <div key={g.group}>
                <button type="button" onClick={() => toggleOpen(gk)} className="w-full flex items-center gap-2 px-3 py-2 text-left font-bold" style={{ background: "#e8f0fb", borderBottom: "1px solid #d5e2f3", color: g.group === UNGROUPED ? "#92400e" : "#1e3a8a" }}>
                  <i className={`pi ${isOpen(gk) ? "pi-chevron-down" : "pi-chevron-right"}`} style={{ fontSize: "0.7rem" }} />
                  <span className="flex-1">{g.group}</span><span className="text-xs font-normal text-gray-500">{g.count}</span>
                </button>
                {isOpen(gk) && g.subgroups.map((s) => {
                  const sk = `s:${g.group}|${s.subgroup}`;
                  return (
                    <div key={sk}>
                      {s.subgroup && (
                        <button type="button" onClick={() => toggleOpen(sk)} className="w-full flex items-center gap-2 pl-6 pr-3 py-1.5 text-left text-sm font-semibold" style={{ background: "#f3f7fc", borderBottom: "1px solid #e3ebf5" }}>
                          <i className={`pi ${isOpen(sk) ? "pi-chevron-down" : "pi-chevron-right"}`} style={{ fontSize: "0.65rem" }} />
                          <span className="flex-1">{s.subgroup}</span><span className="text-xs font-normal text-gray-500">{s.tests.length}</span>
                        </button>
                      )}
                      {(!s.subgroup || isOpen(sk)) && s.tests.map((t) => {
                        const on = sel.has(t.name); const off = t.selectable === false;
                        return (
                          <button key={t.id || t.name} type="button" disabled={off && !on} onClick={() => onToggle(t.name)}
                            className="w-full text-left py-2 pr-3 flex items-center gap-2.5 hover:bg-blue-50"
                            style={{ paddingLeft: s.subgroup ? "2.75rem" : "1.5rem", borderBottom: "1px solid #f1f5f9", background: on ? "#eff6ff" : "#fff", opacity: off ? 0.5 : 1 }}>
                            <span className="flex items-center justify-center h-5 w-5 rounded shrink-0" style={{ border: `1.5px solid ${on ? "#2563eb" : "#cbd5e1"}`, background: on ? "#2563eb" : "#fff" }}>
                              {on && <i className="pi pi-check text-white" style={{ fontSize: "0.7rem" }} />}
                            </span>
                            <span className="flex-1 min-w-0 truncate">{t.name}{t.code ? <span className="ml-2 text-xs text-gray-400 font-mono">{t.code}</span> : null}{off ? <span className="ml-2 text-xs text-red-600">inactive</span> : null}</span>
                            <span className="shrink-0">{priceCell ? priceCell(t) : Number(t.price).toLocaleString("en-PK")}</span>
                          </button>
                        );
                      })}
                    </div>
                  );
                })}
              </div>
            );
          })}
      </div>
    </div>
  );
};
