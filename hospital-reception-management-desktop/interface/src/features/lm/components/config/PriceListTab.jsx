import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { SearchInput } from "../SearchInput";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { flattenTree } from "../../utils/categoryTree";
import { STATUS_FILTERS, buildPriceTree, hasPrice, joinTests, missingPrice, pkr, rowHasPrice, unconfigured } from "../../utils/priceListHelpers";
import { PriceEditDialog } from "./PriceEditDialog";

/**
 * The complete laboratory price list: Department -> Subcategory -> Tests -> price. Totals are sums of the tests below
 * (active tests with a price); no category price exists. Prices are read live from Hospital Setup, so an edit anywhere shows
 * here at once. Search and filters narrow the list.
 */
export const PriceListTab = ({ refreshKey }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState({ tests: [], categories: [], catalogue: [] });
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [categoryCode, setCategoryCode] = useState("");
  const [status, setStatus] = useState("all");
  const [priceItem, setPriceItem] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, c, cat] = await Promise.all([lmApi.config.list("tests"), lmApi.config.list("categories"), lmApi.config.catalogue()]);
      setData({ tests: t.tests || [], categories: c.categories || [], catalogue: cat.catalogue || [] });
    } catch (e) { showGlobalToast({ severity: "error", summary: "Price list", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const rows = useMemo(() => joinTests(data.tests, data.catalogue), [data]);
  const tree = useMemo(() => buildPriceTree(data.categories, rows, { query, categoryCode, status }), [data, rows, query, categoryCode, status]);
  const catOptions = useMemo(() => [{ label: "All categories", value: "" }, ...flattenTree(data.categories).map((c) => ({ label: `${"— ".repeat(c.depth - 1)}${c.name}`, value: c.code }))], [data.categories]);
  const noPrice = missingPrice(rows);
  const orphan = unconfigured(data.catalogue);
  const grand = tree.nodes.filter((n) => !n.parentCode || !tree.nodes.some((p) => p.code === n.parentCode)).reduce((s, n) => s + n.total, 0);

  const testRow = (t) => (
    <tr key={t.code} className={`border-t ${t.active ? "" : "text-gray-400"}`}>
      <td className="py-1 pl-2 font-mono text-xs">{t.code}</td>
      <td>{t.name}{!t.active && <Tag value="Inactive" severity="warning" className="ml-2" />}</td>
      <td className="text-right font-mono">
        {t.price === null ? <Tag value="Hospital Setup test missing" severity="danger" /> : rowHasPrice(t) ? pkr(t.price) : <Tag value="No price set" severity="danger" />}
        {t.fieldPriced && <Tag value="Billed by field" severity="info" className="ml-1" tooltip="The total is the sum of the field prices. Change them in Tests > Edit test." />}
        {t.demoPrice && <Tag value="DEMO" severity="warning" className="ml-1" />}
      </td>
      <td className="w-10 text-right">{t.priceItem && !t.fieldPriced && <Button icon="pi pi-pencil" text size="small" tooltip="Edit price" onClick={() => setPriceItem(t.priceItem)} />}</td>
    </tr>
  );

  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-500">Every category and subcategory with its tests and prices (PKR). A test priced by its fields shows the sum of its field prices (not editable here); any other test shows its Hospital Setup price. Totals add up the active, priced tests below them; a category itself has no price.</p>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={query} onChange={setQuery} placeholder="Search test name or code" width="16rem" />
        <Dropdown value={categoryCode} options={catOptions} onChange={(e) => setCategoryCode(e.value)} className="w-64" />
        <Dropdown value={status} options={STATUS_FILTERS} onChange={(e) => setStatus(e.value)} className="w-48" />
        <Button icon="pi pi-refresh" label="Refresh" outlined onClick={load} loading={loading} />
      </div>
      {noPrice.length > 0 && <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm"><strong>{noPrice.length} active test{noPrice.length === 1 ? " has" : "s have"} no price:</strong> {noPrice.map((t) => t.name).join(", ")}. <Button label="Show them" link size="small" onClick={() => { setStatus("noprice"); setCategoryCode(""); setQuery(""); }} /></div>}
      {tree.nodes.length === 0 && tree.uncategorised.length === 0 && <div className="p-3 rounded bg-gray-50 text-gray-600 text-sm">{loading ? "Loading…" : "No tests match."}</div>}
      {tree.nodes.map((n) => (
        <div key={n.code} style={{ marginLeft: (n.depth - 1) * 20 }} className="border rounded">
          <div className={`flex items-center justify-between px-3 py-2 ${n.depth === 1 ? "bg-blue-50" : "bg-gray-50"}`}>
            <div className={n.depth === 1 ? "font-semibold" : "font-medium"}>{n.depth === 1 ? "" : "↳ "}{n.name}{!n.active && <Tag value="Inactive category" severity="warning" className="ml-2" />}</div>
            <div className="text-sm text-gray-600">{n.count} test{n.count === 1 ? "" : "s"} · total <span className="font-mono font-semibold">{pkr(n.total)}</span>{n.total !== n.ownTotal && <span className="text-xs"> (this level {pkr(n.ownTotal)})</span>}</div>
          </div>
          {n.tests.length > 0 && <table className="w-full text-sm"><thead><tr className="text-left text-xs text-gray-500"><th className="pl-2 w-28">Code</th><th>Test</th><th className="text-right">Price (PKR)</th><th /></tr></thead><tbody>{n.tests.map(testRow)}</tbody></table>}
          {n.tests.length === 0 && <div className="px-3 py-1 text-xs text-gray-400">No tests directly in this category.</div>}
        </div>
      ))}
      {tree.uncategorised.length > 0 && (
        <div className="border rounded"><div className="px-3 py-2 bg-amber-50 font-medium">No category</div>
          <table className="w-full text-sm"><tbody>{tree.uncategorised.map(testRow)}</tbody></table></div>
      )}
      <div className="text-sm text-gray-600">Shown: {tree.shownCount} test{tree.shownCount === 1 ? "" : "s"} · total of top-level categories <span className="font-mono font-semibold">{pkr(grand)}</span></div>
      {orphan.length > 0 && (
        <div className="border rounded"><div className="px-3 py-2 bg-gray-50 font-medium">In Hospital Setup but not configured for the laboratory yet</div>
          <table className="w-full text-sm"><tbody>{orphan.map((c) => <tr key={c.id} className="border-t"><td className="pl-2 py-1">{c.name}</td><td className="text-right font-mono">{hasPrice(c.price) ? pkr(c.price) : <Tag value="No price set" severity="danger" />}</td><td className="w-10 text-right"><Button icon="pi pi-pencil" text size="small" tooltip="Edit price" onClick={() => setPriceItem(c)} /></td></tr>)}</tbody></table>
          <div className="px-3 py-1 text-xs text-gray-500">These can be billed at reception but have no category, sample type or template. Configure them in the Tests tab.</div></div>
      )}
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
    </div>
  );
};
