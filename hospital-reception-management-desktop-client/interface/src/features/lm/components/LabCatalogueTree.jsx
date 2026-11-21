import { useCallback, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { Tag } from "primereact/tag";
import { lmApi, errorText } from "../api/lmApi";
import { buildGroups, filterRows, groupNames, subgroupNames, UNGROUPED } from "../utils/registrationCatalogue";
import { pkr } from "../utils/priceListHelpers";

/**
 * Read-only view of the laboratory catalogue as a hierarchy: Group -> Subgroup -> Test -> Attributes with prices. Search by test or
 * attribute name or code, narrow by group and subgroup, expand or collapse. Nothing is edited here: whole-test prices are edited in
 * Hospital Setup (Base Prices) and the price of each field (its "attribute") in Laboratory -> Configuration -> Tests -> Edit test.
 */
export const LabCatalogueTree = () => {
  const [rows, setRows] = useState(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [group, setGroup] = useState("");
  const [subgroup, setSubgroup] = useState("");
  const [closed, setClosed] = useState(() => new Set());

  const load = useCallback(async () => {
    setError(""); setRows(null);
    try { setRows((await lmApi.registrationCatalogue()).tests || []); } catch (e) { setError(errorText(e, "Could not load the laboratory catalogue.")); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const q = query.trim().toLowerCase();
  // A match on an attribute name also shows its test.
  const shown = useMemo(() => {
    if (!rows) return [];
    const base = filterRows(rows, { query: "", group, subgroup });
    if (!q) return base;
    return base.filter((r) => `${r.name} ${r.code || ""}`.toLowerCase().includes(q) || (r.attributes || []).some((a) => `${a.name} ${a.code}`.toLowerCase().includes(q)));
  }, [rows, q, group, subgroup]);
  const tree = useMemo(() => buildGroups(shown), [shown]);
  const toggle = (k) => setClosed((c) => { const n = new Set(c); if (n.has(k)) n.delete(k); else n.add(k); return n; });
  const isOpen = (k) => !!q || !closed.has(k);
  const allKeys = tree.flatMap((g) => [`g:${g.group}`, ...g.subgroups.map((s) => `s:${g.group}|${s.subgroup}`)]);

  if (error) return <div className="p-3 rounded bg-red-50 text-red-700 text-sm flex items-center justify-between">{error}<Button label="Try again" size="small" outlined onClick={load} /></div>;
  if (!rows) return <div className="p-4 text-sm text-gray-500" role="status"><i className="pi pi-spin pi-spinner mr-2" />Loading the laboratory catalogue…</div>;

  const testRow = (t, indent) => (
    <div key={t.id || t.name}>
      <div className="flex items-center gap-2 py-1.5 pr-3 border-t" style={{ paddingLeft: indent }}>
        <i className={`pi ${t.pricing === "attributes" ? "pi-list" : "pi-circle"} text-xs text-gray-400`} aria-hidden="true" />
        <span className="font-medium">{t.name}</span>
        {t.code && <span className="text-xs font-mono text-gray-500">{t.code}</span>}
        {!t.active && <Tag value="Inactive" severity="warning" />}
        {t.pricing === "attributes" ? <Tag value={`${t.attributes.length} priced fields`} severity="info" /> : <Tag value="Whole test" severity="secondary" />}
        <span className="ml-auto font-mono text-sm font-semibold">{pkr(t.pricing === "attributes" ? t.attributes.reduce((s, a) => s + (Number(a.price) || 0), 0) : t.price)}</span>
      </div>
      {t.pricing === "attributes" && t.attributes.map((a) => (
        <div key={a.id} className="flex items-center gap-2 py-1 pr-3 text-sm text-gray-700" style={{ paddingLeft: indent + 28, background: "#fafcff" }}>
          <span aria-hidden="true">↳</span><span>{a.name}</span><span className="text-xs font-mono text-gray-400">{a.code}</span>
          <span className="ml-auto font-mono">{pkr(a.price)}</span>
        </div>
      ))}
    </div>
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">Laboratory groups, subgroups, tests and priced fields as reception sees them. For a test billed by field the amount shown is the total of all its priced fields; reception is billed only for the fields ticked (all start ticked).</p>
      <div className="flex flex-wrap items-center gap-2">
        <span className="relative flex-1 min-w-[14rem]">
          <i className="pi pi-search absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" aria-hidden="true" />
          <InputText value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search test or field" aria-label="Search test or field" className="w-full" style={{ paddingLeft: "2.25rem" }} />
        </span>
        <Dropdown value={group} options={[{ label: "All groups", value: "" }, ...groupNames(rows).map((g) => ({ label: g, value: g }))]} onChange={(e) => { setGroup(e.value); setSubgroup(""); }} className="w-52" placeholder="All groups" aria-label="Filter by group" />
        <Dropdown value={subgroup} options={[{ label: "All subgroups", value: "" }, ...subgroupNames(rows, group).map((g) => ({ label: g, value: g }))]} onChange={(e) => setSubgroup(e.value)} className="w-52" placeholder="All subgroups" aria-label="Filter by subgroup" disabled={!subgroupNames(rows, group).length} />
        <Button label="Expand all" icon="pi pi-angle-double-down" text size="small" onClick={() => setClosed(new Set())} disabled={!!q} />
        <Button label="Collapse all" icon="pi pi-angle-double-up" text size="small" onClick={() => setClosed(new Set(allKeys))} disabled={!!q} />
        <Button icon="pi pi-refresh" text onClick={load} aria-label="Reload" tooltip="Reload" />
      </div>
      {rows.length === 0 && <div className="p-6 text-center text-sm text-gray-500 border border-dashed rounded-lg">No laboratory tests yet. Add tests in Base Prices and configure them in Laboratory → Configuration.</div>}
      {rows.length > 0 && tree.length === 0 && <div className="p-6 text-center text-sm text-gray-500 border border-dashed rounded-lg">Nothing matches the search or filter.</div>}
      <div className="border rounded-lg overflow-hidden" style={{ borderColor: "#e2e8f0", display: tree.length ? undefined : "none" }}>
        {tree.map((g) => {
          const gk = `g:${g.group}`;
          return (
            <div key={g.group}>
              <button type="button" onClick={() => toggle(gk)} aria-expanded={isOpen(gk)} className="w-full flex items-center gap-2 px-3 py-2 text-left font-semibold" style={{ background: g.group === UNGROUPED ? "#fffbeb" : "#eff6ff" }}>
                <i className={`pi pi-chevron-${isOpen(gk) ? "down" : "right"} text-xs`} aria-hidden="true" />{g.group}<span className="ml-auto text-xs font-normal text-gray-500">{g.count} test{g.count === 1 ? "" : "s"}</span>
              </button>
              {isOpen(gk) && g.subgroups.map((s) => {
                if (!s.subgroup) return <div key={`${gk}|`}>{s.tests.map((t) => testRow(t, 28))}</div>;
                const sk = `s:${g.group}|${s.subgroup}`;
                return (
                  <div key={sk}>
                    <button type="button" onClick={() => toggle(sk)} aria-expanded={isOpen(sk)} className="w-full flex items-center gap-2 py-1.5 pr-3 text-left font-medium border-t" style={{ background: "#f8fafc", paddingLeft: 28 }}>
                      <i className={`pi pi-chevron-${isOpen(sk) ? "down" : "right"} text-xs`} aria-hidden="true" />{s.subgroup}<span className="ml-auto text-xs font-normal text-gray-500">{s.tests.length}</span>
                    </button>
                    {isOpen(sk) && s.tests.map((t) => testRow(t, 52))}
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
