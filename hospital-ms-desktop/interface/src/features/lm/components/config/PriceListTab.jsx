import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { SearchInput } from "../SearchInput";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { flattenTree } from "../../utils/categoryTree";
import { STATUS_FILTERS, filterTests, hasPrice, joinTests, missingPrice, notInHospitalSetup, pathOf, pkr, removable, rowHasPrice, unconfigured } from "../../utils/priceListHelpers";
import { ConfirmDialog } from "primereact/confirmdialog";
import { useRemoveTests } from "./useRemoveTests";
import { IconAction, LabTableHeader, TABLE_PROPS, withSerial } from "../LabPage";
import { PriceEditDialog } from "./PriceEditDialog";
import { useSettings } from "@/hooks/useSettings";
import { settingsApi } from "@/features/settings/api/settingApi";
import { normalizePatientTypes } from "@/features/settings/utils/patientBilling";
import { PriceField } from "@/features/settings/components/setup/CategoryPricing";
import { categoryPrice, clearPrice, hasOwnPrice, labModeOf, ownPriceCount, setAll, setPrice } from "../../utils/categoryLabPrices";

/**
 * The complete laboratory price list: Department -> Subcategory -> Tests -> price. Totals are sums of the tests below
 * (active tests with a price). Prices are read live, so an edit anywhere shows here at once. Search and filters narrow the list.
 *
 * "Prices for" switches the list from the STANDARD price to what one patient category (Civil, Zakat, Health Card ...) pays for each test:
 * type a price to give that category its own, 0 is free, reset to follow the standard price, or set the whole laboratory free / full price.
 */
export const PriceListTab = ({ refreshKey }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState({ tests: [], categories: [], catalogue: [] });
  const [loading, setLoading] = useState(false);
  const [query, setQuery] = useState("");
  const [categoryCode, setCategoryCode] = useState("");
  const [status, setStatus] = useState("all");
  const [priceItem, setPriceItem] = useState(null);
  const { settings, setSettings } = useSettings();
  const [forType, setForType] = useState("");                  // "" = the standard price; otherwise a patient category name
  const [savingKey, setSavingKey] = useState(null);
  const types = useMemo(() => normalizePatientTypes(settings?.patientTypes), [settings?.patientTypes]);
  const type = types.find((t) => t.name === forType) || null;

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, c, cat] = await Promise.all([lmApi.config.list("tests"), lmApi.config.list("categories"), lmApi.config.catalogue()]);
      setData({ tests: t.tests || [], categories: c.categories || [], catalogue: cat.catalogue || [] });
    } catch (e) { showGlobalToast({ severity: "error", summary: "Price list", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load, refreshKey]);

  const rows = useMemo(() => joinTests(data.tests, data.catalogue), [data]);
  const catOptions = useMemo(() => [{ label: "All categories", value: "" }, ...flattenTree(data.categories).map((c) => ({ label: `${"— ".repeat(c.depth - 1)}${c.name}`, value: c.code }))], [data.categories]);
  const noPrice = missingPrice(rows);
  const askRemove = useRemoveTests(load);
  const gone = removable(rows);
  const orphan = unconfigured(data.catalogue);
  const typeOptions = useMemo(() => [{ label: "Standard price (everyone)", value: "" }, ...types.map((t) => ({ label: t.name, value: t.name }))], [types]);
  /** What a patient of the chosen category pays for one row (the standard price when no category is chosen). */
  const dueOf = (t) => (type && t.priceItem ? categoryPrice(type, t.priceItem, t.price) : Number(t.price) || 0);

  /** Save ONE category's changed prices. The other categories are sent back exactly as they are; nothing else in the settings is touched. */
  const saveType = async (next, key, label) => {
    setSavingKey(key);
    try {
      const res = await settingsApi.updateFeeConfig({ patientTypes: types.map((t) => (t.name === next.name ? next : t)) });
      setSettings?.((prev) => ({ ...(prev || {}), ...(res?.settings || {}) }));
      showGlobalToast({ severity: "success", summary: "Saved", detail: label, life: 2200 });
    } catch (e) { showGlobalToast({ severity: "error", summary: "Could not save", detail: e?.response?.data?.message || errorText(e), life: 5000 }); } finally { setSavingKey(null); }
  };

  // One flat, sorted list; the table groups it by department and each group header carries that department's total.
  const list = useMemo(() => filterTests(rows, data.categories, { query, categoryCode, status })
    .map((t) => ({ ...t, ...pathOf(t.categoryCode, data.categories) }))
    .map((t) => ({ ...t, department: t.department || "No category" }))
    .sort((a, b) => a.department.localeCompare(b.department) || String(a.code).localeCompare(String(b.code))), [rows, data.categories, query, categoryCode, status]);
  const groupTotals = useMemo(() => {
    const out = {};
    for (const t of list) { const g = (out[t.department] = out[t.department] || { count: 0, total: 0 }); g.count += 1; if (t.active && rowHasPrice(t)) g.total += dueOf(t); }
    return out;
  }, [list, type]);   // eslint-disable-line react-hooks/exhaustive-deps
  const grandTotal = Object.values(groupTotals).reduce((s, g) => s + g.total, 0);

  const header = (
    <LabTableHeader title={type ? `Price list: what ${type.name} pays` : "Price list"} count={list.length} countLabel="Tests shown"
      subtitle={type
        ? `What a ${type.name} patient pays for each test. Type a price to give ${type.name} its own (0 is free); the arrow puts a test back on the standard price. Full price and All free set every test at once.`
        : "Every test with its category and price (PKR). A test priced by its fields shows the sum of its field prices (change those in Tests, Edit); any other test shows its price. A department's total adds up its active, priced tests."}
      actions={<>
        {type && <>
          <span className="text-xs text-gray-500">Set every price:</span>
          <Button label="Full price" icon="pi pi-wallet" size="small" outlined={labModeOf(type) !== "standard"} onClick={() => saveType(setAll(type, "standard"), "all", `${type.name}: every test at the standard price`)} loading={savingKey === "all"} data-testid="cat-full" />
          <Button label="All free" icon="pi pi-verified" size="small" outlined={labModeOf(type) !== "free"} severity={labModeOf(type) === "free" ? "success" : "secondary"} onClick={() => saveType(setAll(type, "free"), "all", `${type.name}: laboratory is free`)} data-testid="cat-free" />
        </>}
        <Button icon="pi pi-refresh" label="Refresh" size="small" outlined onClick={load} loading={loading} />
      </>}
      filters={<>
        <Dropdown value={forType} options={typeOptions} onChange={(e) => setForType(e.value ?? "")} placeholder="Standard price (everyone)" style={{ minWidth: "16rem" }} aria-label="Prices for" data-testid="prices-for" />
        <SearchInput value={query} onChange={setQuery} placeholder="Search test name or code" width="16rem" />
        <Dropdown value={categoryCode} options={catOptions} onChange={(e) => setCategoryCode(e.value ?? "")} placeholder="All categories" style={{ minWidth: "16rem" }} />
        <Dropdown value={status} options={STATUS_FILTERS} onChange={(e) => setStatus(e.value)} style={{ minWidth: "12rem" }} />
        <span className="text-sm text-gray-600 ml-auto">{type && ownPriceCount(type) > 0 ? `${ownPriceCount(type)} own price${ownPriceCount(type) === 1 ? "" : "s"} · ` : ""}Total of the tests shown: <span className="font-mono font-semibold">{pkr(grandTotal)}</span></span>
      </>} />
  );

  return (
    <div className="space-y-3">
      {noPrice.length > 0 && <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm"><strong>{noPrice.length} active test{noPrice.length === 1 ? " has" : "s have"} no price:</strong> {noPrice.map((t) => t.name).join(", ")}. <Button label="Show them" link size="small" onClick={() => { setStatus("noprice"); setCategoryCode(""); setQuery(""); }} />{gone.length > 0 && <Button label={`Delete the ${gone.length} that ${gone.length === 1 ? "is" : "are"} no longer on the price list`} icon="pi pi-trash" size="small" severity="danger" outlined className="ml-2" onClick={() => askRemove(gone)} data-testid="remove-missing" />}</div>}
      <DataTable value={withSerial(list)} header={header} loading={loading} emptyMessage={loading ? "Loading…" : "No tests match."} dataKey="code"
        rowGroupMode="subheader" groupRowsBy="department" sortMode="single" sortField="department" sortOrder={1}
        rowGroupHeaderTemplate={(t) => { const g = groupTotals[t.department] || { count: 0, total: 0 }; return <span className="font-semibold">{t.department} <span className="font-normal text-gray-500">· {g.count} test{g.count === 1 ? "" : "s"} · total <span className="font-mono">{pkr(g.total)}</span></span></span>; }}
        {...TABLE_PROPS}>
        <Column field="_sn" header="S. No" />
        <Column header="Code" body={(t) => <span className={`font-mono ${t.active ? "" : "text-gray-400"}`}>{t.code}</span>} />
        <Column header="Test" body={(t) => <span className={t.active ? "" : "text-gray-400"}>{t.name}{!t.active && <Tag value="Inactive" severity="warning" className="ml-2" />}</span>} />
        <Column header="Subcategory" body={(t) => t.subcategory || "-"} />
        {!type && <Column header="Price (PKR)" body={(t) => (
          <span className="font-mono">
            {t.price === null ? <Tag value="Not on the price list" severity="danger" /> : rowHasPrice(t) ? pkr(t.price) : <Tag value="No price set" severity="danger" />}
            {t.fieldPriced && <Tag value="Billed by field" severity="info" className="ml-1" tooltip="The total is the sum of the field prices. Change them in Tests > Edit test." />}
            {t.demoPrice && <Tag value="DEMO" severity="warning" className="ml-1" />}
          </span>)} />}
        {type && <Column header="Standard price" body={(t) => <span className="font-mono text-gray-500">{t.price === null ? "-" : pkr(t.price)}</span>} />}
        {type && <Column header={`${type.name} pays`} body={(t) => (t.priceItem
          ? <PriceField value={dueOf(t)} own={hasOwnPrice(type, t.priceItem)} width="9.5rem" onCommit={(v) => saveType(setPrice(type, t.priceItem, v, t.price), `row:${t.code}`, `${type.name} · ${t.name}`)} />
          : <span className="text-xs text-gray-400">not on the price list</span>)} />}
        <Column header="Actions" body={(t) => (type ? (
          <div className="flex items-center gap-2">
            {t.priceItem && hasOwnPrice(type, t.priceItem) ? <IconAction icon="pi-replay" severity="secondary" tip="Back to the standard price" onClick={() => saveType(clearPrice(type, t.priceItem), `row:${t.code}`, `${type.name} · ${t.name} back to the standard price`)} testId={`reset-${t.code}`} /> : null}
          </div>
        ) : (
          <div className="flex items-center gap-2">
            {t.priceItem && !t.fieldPriced ? <IconAction icon="pi-pencil" severity="warning" tip="Edit price" onClick={() => setPriceItem(t.priceItem)} /> : null}
            <IconAction icon="pi-trash" severity="danger" tip="Delete this test" onClick={() => askRemove([t])} testId={`remove-${t.code}`} />
          </div>)
        )} />
      </DataTable>
      {orphan.length > 0 && (
        <DataTable value={withSerial(orphan)} dataKey="id" header={<LabTableHeader title="On the price list but not set up for the laboratory yet" subtitle="These can be billed at reception but have no category, sample type or template. Configure them in the Tests tab." count={orphan.length} countLabel="Tests" />} {...TABLE_PROPS}>
          <Column field="_sn" header="S. No" />
          <Column header="Test" body={(c) => c.name} />
          <Column header="Price (PKR)" body={(c) => <span className="font-mono">{hasPrice(c.price) ? pkr(c.price) : <Tag value="No price set" severity="danger" />}</span>} />
          <Column header="Actions" body={(c) => (
            <div className="flex items-center gap-2">
              <IconAction icon="pi-pencil" severity="warning" tip="Edit price" onClick={() => setPriceItem(c)} />
              <IconAction icon="pi-trash" severity="danger" tip="Delete this test" onClick={() => askRemove([{ name: c.name, code: null, priceItem: { id: c.id } }])} testId={`delete-${c.id}`} />
            </div>)} />
        </DataTable>
      )}
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
      <ConfirmDialog />
    </div>
  );
};
