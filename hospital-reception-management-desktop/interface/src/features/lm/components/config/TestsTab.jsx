import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { InputSwitch } from "primereact/inputswitch";
import { Checkbox } from "primereact/checkbox";
import { SelectButton } from "primereact/selectbutton";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { FormRenderer } from "../FormRenderer";
import { fieldsOf, isNumericType, parseOptions, typeLabel } from "../../utils/templateHelpers";
import { OPTION_SHORTCUTS, applyOptionShortcut, buildTestBody, fromUiFieldConfigs, toUiFieldConfig, toUiFieldConfigs } from "../../utils/testConfigHelpers";
import { parseFieldPrice, pricingSummary, toUiMinPercent, toUiPrices, validateFieldPrices } from "../../utils/fieldPricingHelpers";
import { flattenTree } from "../../utils/categoryTree";
import { SearchInput } from "../SearchInput";
import { PriceEditDialog } from "./PriceEditDialog";
import { STATUS_FILTERS, filterTests, joinTests, parsePrice, pathOf, pkr, rowHasPrice } from "../../utils/priceListHelpers";

const GENDERS = [{ label: "Any gender", value: "any" }, { label: "Male", value: "male" }, { label: "Female", value: "female" }];
const emptyRange = () => ({ gender: "any", ageMinYears: "", ageMaxYears: "", low: "", high: "", text: "", criticalLow: "", criticalHigh: "", provisional: true, basis: "" });

/** One template field's test-specific settings: label, unit, decimals, limits, options, text note, age/gender ranges. */
const FieldSettings = ({ field, ui, onChange, price = "", priceError = "", onPrice }) => {
  const numeric = isNumericType(field.type);
  const set = (patch) => onChange({ ...ui, ...patch });
  const setRange = (i, patch) => set({ ranges: ui.ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  const priced = String(price).trim() !== "" && !priceError;
  return (
    <div className="border rounded p-3 space-y-2" data-testid={`field-card-${field.code}`}>
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs bg-gray-100 rounded px-1">{field.code}</span>
        <span className="font-medium">{field.label || field.code}</span>
        <Tag value={typeLabel(field.type)} severity="info" />{field.required && <Tag value="Required" severity="secondary" />}
        {priced && <Tag value={`Orderable · PKR ${Number(parseFieldPrice(price).value).toLocaleString("en-PK", { maximumFractionDigits: 2 })}`} severity="success" />}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <div className="md:col-span-2"><label className="block text-xs text-gray-500">Label shown for this test (optional)</label><InputText value={ui.label} onChange={(e) => set({ label: e.target.value })} className="w-full" /></div>
        <div>
          <label className="block text-xs text-gray-500" htmlFor={`price-${field.code}`}>Price (PKR)</label>
          <InputText id={`price-${field.code}`} value={price} onChange={(e) => onPrice && onPrice(e.target.value)} className={`w-full font-mono ${priceError ? "p-invalid" : ""}`} inputMode="decimal" maxLength={12} autoComplete="off" placeholder="not priced" aria-label={`Price of ${field.label || field.code}`} aria-invalid={!!priceError} />
          {priceError && <small className="text-red-600" role="alert">{priceError}</small>}
        </div>
        {numeric && <div><label className="block text-xs text-gray-500">Unit</label><InputText value={ui.unit} onChange={(e) => set({ unit: e.target.value })} className="w-full" maxLength={20} /></div>}
        {(field.type === "decimal" || field.type === "percentage") && <div><label className="block text-xs text-gray-500">Decimal places</label><InputText value={ui.precision} onChange={(e) => set({ precision: e.target.value })} className="w-full" inputMode="numeric" /></div>}
        {field.type === "text" && <div><label className="block text-xs text-gray-500">Maximum length</label><InputText value={ui.maxLength} onChange={(e) => set({ maxLength: e.target.value })} className="w-full" inputMode="numeric" /></div>}
      </div>
      {numeric && (
        <div>
          <label className="block text-xs text-gray-500" htmlFor={`quick-${field.code}`}>Quick values (optional, one per line). The technician picks one from a dropdown or still types any other number. It is a shortcut, never a limit.</label>
          <InputTextarea id={`quick-${field.code}`} value={ui.quickValuesText || ""} onChange={(e) => set({ quickValuesText: e.target.value })} rows={2} className="w-full font-mono" placeholder={"e.g. 5.0\n5.5\n6.0"} />
        </div>
      )}
      {(field.type === "dropdown" || field.type === "multiselect") && (
        <div>
          <div className="flex flex-wrap items-center gap-1 mb-1">
            <label className="block text-xs text-gray-500 mr-1" htmlFor={`opts-${field.code}`}>Options (one per line; the technician chooses from these)</label>
            <span className="text-xs text-gray-400">Quick fill:</span>
            {OPTION_SHORTCUTS.map((s) => <Button key={s.key} label={s.label} size="small" text type="button" className="py-0 px-1 text-xs" onClick={() => set({ optionsText: applyOptionShortcut(s.key) })} data-testid={`shortcut-${field.code}-${s.key}`} />)}
          </div>
          <InputTextarea id={`opts-${field.code}`} value={ui.optionsText} onChange={(e) => set({ optionsText: e.target.value })} rows={4} className="w-full" />
        </div>
      )}
      {field.type === "dropdown" && (
        <div className="flex flex-wrap items-end gap-4">
          <div className="flex items-center gap-2">
            <Checkbox inputId={`custom-${field.code}`} checked={!!ui.allowCustom} onChange={(e) => set({ allowCustom: !!e.checked })} />
            <label htmlFor={`custom-${field.code}`} className="text-sm">Also allow a typed result (&quot;Other&quot;)</label>
          </div>
          <div>
            <label className="block text-xs text-gray-500">Pre-selected default (optional)</label>
            <Dropdown value={ui.defaultValue || null} options={parseOptions(ui.optionsText)} onChange={(e) => set({ defaultValue: e.value || "" })} showClear placeholder="No default" className="w-56" aria-label={`Default for ${field.label || field.code}`} />
          </div>
          <span className="text-xs text-gray-500">A default is offered when a new result is started; the technician must confirm it before submitting.</span>
        </div>
      )}
      {field.type === "posneg" && (
        <div>
          <label className="block text-xs text-gray-500">Pre-selected default (optional)</label>
          <Dropdown value={ui.defaultValue || null} options={[{ label: "Positive", value: "positive" }, { label: "Negative", value: "negative" }]} onChange={(e) => set({ defaultValue: e.value || "" })} showClear placeholder="No default" className="w-56" aria-label={`Default for ${field.label || field.code}`} />
        </div>
      )}
      <div><label className="block text-xs text-gray-500">Reference note (free text, optional)</label><InputText value={ui.referenceText} onChange={(e) => set({ referenceText: e.target.value })} className="w-full" /></div>
      <div>
        <div className="flex items-center justify-between"><label className="block text-xs text-gray-500">Reference ranges by gender and age (age in years; the maximum age is exclusive)</label><Button label="Add range" icon="pi pi-plus" text size="small" onClick={() => set({ ranges: [...ui.ranges, emptyRange()] })} /></div>
        {ui.ranges.length > 0 && (
          <table className="w-full text-sm mt-1">
            <thead><tr className="text-left text-xs text-gray-500"><th className="w-36">Gender</th><th>Age from</th><th>Age up to</th>{numeric && <th>Low</th>}{numeric && <th>High</th>}{numeric && <th>Critical below</th>}{numeric && <th>Critical above</th>}<th>Text note</th><th title="Not yet verified by this laboratory">Provisional</th><th className="w-10" /></tr></thead>
            <tbody>
              {ui.ranges.map((r, i) => (
                <tr key={i}>
                  <td className="pr-1 py-0.5"><Dropdown value={r.gender} options={GENDERS} onChange={(e) => setRange(i, { gender: e.value })} className="w-full" /></td>
                  <td className="pr-1"><InputText value={r.ageMinYears} onChange={(e) => setRange(i, { ageMinYears: e.target.value })} className="w-full" inputMode="decimal" /></td>
                  <td className="pr-1"><InputText value={r.ageMaxYears} onChange={(e) => setRange(i, { ageMaxYears: e.target.value })} className="w-full" inputMode="decimal" /></td>
                  {numeric && <td className="pr-1"><InputText value={r.low} onChange={(e) => setRange(i, { low: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  {numeric && <td className="pr-1"><InputText value={r.high} onChange={(e) => setRange(i, { high: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  {numeric && <td className="pr-1"><InputText value={r.criticalLow} onChange={(e) => setRange(i, { criticalLow: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  {numeric && <td className="pr-1"><InputText value={r.criticalHigh} onChange={(e) => setRange(i, { criticalHigh: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  <td className="pr-1"><InputText value={r.text} onChange={(e) => setRange(i, { text: e.target.value })} className="w-full" title={r.basis || ""} /></td>
                  <td className="pr-1 text-center"><InputSwitch checked={!!r.provisional} onChange={(e) => setRange(i, { provisional: e.value })} tooltip={r.basis || "Mark off only after the laboratory has verified this range"} /></td>
                  <td><Button icon="pi pi-trash" text severity="danger" size="small" onClick={() => set({ ranges: ui.ranges.filter((_, j) => j !== i) })} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
};

/** Test definitions: link to a Hospital Setup test, category, sample types, template (pinned version) and field settings. */
export const TestsTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [tests, setTests] = useState([]);
  const [lists, setLists] = useState({ categories: [], sampleTypes: [], templates: [], catalogue: [], removed: [] });
  const [loading, setLoading] = useState(false);
  const [form, setForm] = useState(null);
  const [tplDef, setTplDef] = useState(null);       // the pinned template version's structure
  const [error, setError] = useState("");
  const [preview, setPreview] = useState(false);
  const [priceItem, setPriceItem] = useState(null);
  const [query, setQuery] = useState("");
  const [catFilter, setCatFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, c, s, tp, cat] = await Promise.all([lmApi.config.list("tests"), lmApi.config.list("categories"), lmApi.config.list("sample-types"), lmApi.config.list("templates"), lmApi.config.catalogue()]);
      setTests(t.tests || []);
      setLists({ categories: c.categories || [], sampleTypes: s.sampleTypes || [], templates: tp.templates || [], catalogue: cat.catalogue || [], removed: cat.removedFromHospitalSetup || [] });
    } catch (e) { showGlobalToast({ severity: "error", summary: "Tests", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  // Load the pinned template version whenever the form's template / version changes.
  useEffect(() => {
    let live = true;
    (async () => {
      if (!form?.templateCode || !form?.templateVersion) { if (live) setTplDef(null); return; }
      try { const v = await lmApi.config.templateVersion(form.templateCode, form.templateVersion); if (live) setTplDef(v.definition); } catch (e) { if (live) setTplDef(null); }
    })();
    return () => { live = false; };
  }, [form?.templateCode, form?.templateVersion]);

  const fields = useMemo(() => fieldsOf(tplDef), [tplDef]);
  const catOptions = useMemo(() => flattenTree(lists.categories).filter((c) => c.active).map((c) => ({ label: `${"— ".repeat(c.depth - 1)}${c.code} · ${c.name}`, value: c.code })), [lists.categories]);
  const typeOptions = lists.sampleTypes.filter((s) => s.active || (form?.sampleTypeCodes || []).includes(s.code)).map((s) => ({ label: `${s.code} · ${s.name}`, value: s.code }));
  const tplOptions = lists.templates.filter((t) => t.active || t.code === form?.templateCode).map((t) => ({ label: `${t.code} · ${t.name}`, value: t.code }));
  const tplHead = lists.templates.find((t) => t.code === form?.templateCode);
  const versionOptions = tplHead ? Array.from({ length: tplHead.version }, (_, i) => ({ label: `Version ${i + 1}${i + 1 === tplHead.version ? " (latest)" : ""}`, value: i + 1 })) : [];
  const mappedIds = new Set(tests.map((t) => t.hmsTestId));
  const catalogueOptions = lists.catalogue.filter((c) => !mappedIds.has(c.id)).map((c) => ({ label: `${c.name}  (Hospital Setup price: ${c.price})`, value: c.id }));

  const rows = useMemo(() => joinTests(tests, lists.catalogue), [tests, lists.catalogue]);
  const shown = useMemo(() => filterTests(rows, lists.categories, { query, categoryCode: catFilter, status: statusFilter }), [rows, lists.categories, query, catFilter, statusFilter]);
  const filterCatOptions = useMemo(() => [{ label: "All categories", value: "" }, ...flattenTree(lists.categories).map((c) => ({ label: `${"— ".repeat(c.depth - 1)}${c.name}`, value: c.code }))], [lists.categories]);
  const noPriceCount = rows.filter((t) => t.active && !rowHasPrice(t)).length;

  const openNew = () => { setError(""); setPreview(false); setForm({ isNew: true, priceMode: "existing", price: "", confirmZero: false, origPrice: null, code: "", name: "", description: "", container: "", collectionInstructions: "", processingMethod: "", turnaroundHours: "", categoryCode: "", hmsTestId: "", sampleTypeCodes: [], templateCode: "", templateVersion: null, ui: {}, prices: {}, minPct: "", active: false, version: null }); };
  const openEdit = (t) => {
    setError(""); setPreview(false);
    const cat = lists.catalogue.find((x) => x.id === t.hmsTestId);
    setForm({ isNew: false, priceMode: "existing", price: cat ? String(cat.price) : "", confirmZero: false, origPrice: cat ? cat.price : null, code: t.code, name: t.name, description: t.description || "", container: t.container || "", collectionInstructions: t.collectionInstructions || "", processingMethod: t.processingMethod || "", turnaroundHours: t.turnaroundHours ?? "", categoryCode: t.categoryCode || "", hmsTestId: t.hmsTestId, hmsTestName: t.hmsTestName, sampleTypeCodes: (t.sampleRequirements || []).map((r) => r.sampleTypeCode), templateCode: t.templateCode || "", templateVersion: t.templateVersion || null, ui: toUiFieldConfigs(t.fieldConfig), prices: toUiPrices(t.fieldPrices), minPct: toUiMinPercent(t.minPricePercent), active: !!t.active, version: t.version });
  };
  // "Price all tests by field": a dry run first (what would change), then the Super Admin confirms.
  const [bulk, setBulk] = useState(null);                      // { plan, running } while the confirm dialog is open
  const startBulk = async () => {
    try { setBulk({ plan: await lmApi.config.priceAllByField(true), running: false }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Price all tests by field", detail: errorText(e), life: 6000 }); }
  };
  const runBulk = async () => {
    setBulk((b) => ({ ...b, running: true }));
    try {
      const r = await lmApi.config.priceAllByField(false);
      setBulk(null);
      showGlobalToast({ severity: "success", summary: "Tests priced by field", detail: `${r.priced.length} test(s) now have field prices that add up to their previous price.`, life: 6000 });
      await load();
    } catch (e) { setBulk(null); showGlobalToast({ severity: "error", summary: "Price all tests by field", detail: errorText(e), life: 7000 }); }
  };
  // "Suggested result dropdowns": test-specific options for findings still typed as text; a dry run first, then the Super Admin confirms.
  const [opts, setOpts] = useState(null);                      // { plan, running } while the dialog is open
  const startOpts = async () => {
    try { setOpts({ plan: await lmApi.config.applyResultOptions(true), running: false }); }
    catch (e) { showGlobalToast({ severity: "error", summary: "Suggested result dropdowns", detail: errorText(e), life: 6000 }); }
  };
  const runOpts = async () => {
    setOpts((o) => ({ ...o, running: true }));
    try {
      const r = await lmApi.config.applyResultOptions(false);
      setOpts(null);
      showGlobalToast({ severity: "success", summary: "Result dropdowns added", detail: `${r.changed.length} test(s) now offer dropdown options (new versions; earlier results are unchanged).`, life: 6000 });
      await load();
    } catch (e) { setOpts(null); showGlobalToast({ severity: "error", summary: "Suggested result dropdowns", detail: errorText(e), life: 7000 }); }
  };
  const patch = (p) => setForm((f) => ({ ...f, ...p }));
  // A different template means different fields: their settings AND prices start empty (a version change of the same template keeps both).
  const pickTemplate = (code) => { const h = lists.templates.find((t) => t.code === code); patch({ templateCode: code, templateVersion: h ? h.version : null, ui: {}, prices: {} }); };
  const setPrice = (code, text) => setForm((f) => ({ ...f, prices: { ...(f.prices || {}), [code]: text } }));

  const priceParsed = parsePrice(form?.price);
  const addingToSetup = !!form && form.isNew && form.priceMode === "new";
  const save = async () => {
    setError("");
    try {
      // Price rules (Hospital Setup stores it): required for a new billable test; for an existing one an empty box leaves the price alone; 0 must be confirmed.
      // A test priced BY FIELD has no whole price of its own: its total is the sum of its field prices, so the price box is not used at all.
      const byField = pricing.byField;
      const wantsPrice = !byField && (addingToSetup || String(form.price || "").trim() !== "");
      if (wantsPrice && !priceParsed.ok) { setError(priceParsed.error); return; }
      if (wantsPrice && priceParsed.zero && !form.confirmZero) { setError("A price of 0 makes this test free. Tick the confirmation under the price to save it."); return; }
      // Field prices: every box must be blank (not orderable) or a valid price; the minimum percentage must be 0-100.
      const priceErrs = validateFieldPrices(fields, form.prices);
      if (Object.keys(priceErrs).length) { const code = Object.keys(priceErrs)[0]; const f = fields.find((x) => x.code === code); setError(`Price of ${f ? f.label || f.code : code}: ${priceErrs[code]}`); return; }
      if (pricing.minError) { setError(pricing.minError); return; }
      let hmsTestId = form.hmsTestId;
      if (addingToSetup) {
        if (!form.name.trim()) { setError("Enter the test name."); return; }
        // creates the billable test in Hospital Setup (it needs a name + price to exist): for a field-priced test the price is the sum of its fields
        const startPrice = byField ? pricing.fullPrice : priceParsed.value;
        hmsTestId = (await lmApi.config.addCatalogueItem(form.name.trim(), startPrice, startPrice === 0)).id;
      }
      const body = buildTestBody({ ...form, hmsTestId }, fields);
      try {
        if (form.isNew) await lmApi.config.create("tests", body); else await lmApi.config.update("tests", form.code, body);
      } catch (e) { if (addingToSetup) { setError(`${errorText(e)} The test was already added to Hospital Setup with its price: choose it under "Existing Hospital Setup test" and save again.`); await load(); return; } throw e; }
      if (!addingToSetup && wantsPrice && form.origPrice !== null && priceParsed.value !== Number(form.origPrice)) await lmApi.config.setPrice(hmsTestId, priceParsed.value, priceParsed.zero);
      setForm(null); await load();
    } catch (e) { setError(errorText(e)); }
  };

  const builtConfig = form ? fromUiFieldConfigs(fields, form.ui) : {};
  // Field pricing as typed (not saved yet): how many fields are priced, the full price and the minimum it gives. Also what save() validates.
  const pricing = pricingSummary(fields, form?.prices, form?.minPct);
  const priceErrs = form ? validateFieldPrices(fields, form.prices) : {};
  const catName = (code) => (lists.categories.find((c) => c.code === code) || {}).name || code;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Configure each test billed in Hospital Setup: category, sample type(s), result template and its field settings. Add a new billable test with its price in the form below (or pick one already in Hospital Setup). The price is stored in Hospital Setup, the number billing uses; change it any time with the pencil in the Price column. A test priced by its fields shows the SUM of its field prices instead (not editable: change the field prices in Edit). Visits already billed keep their old price.</p>
        <div className="flex gap-2">
          <Button label="Price all tests by field" icon="pi pi-list" outlined onClick={startBulk} tooltip="Give every test that has no field prices equal field prices that add up to its current price" data-testid="price-all-by-field" />
          <Button label="Suggested result dropdowns" icon="pi pi-sliders-h" outlined onClick={startOpts} tooltip="Turn findings that are still typed (urine and stool microscopy, culture organism, ...) into dropdowns with test-specific options" data-testid="result-options" />
          <Button label="New test" icon="pi pi-plus" onClick={openNew} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SearchInput value={query} onChange={setQuery} placeholder="Search name or code" width="16rem" />
        <Dropdown value={catFilter} options={filterCatOptions} onChange={(e) => setCatFilter(e.value)} className="w-64" />
        <Dropdown value={statusFilter} options={STATUS_FILTERS} onChange={(e) => setStatusFilter(e.value)} className="w-44" />
        {noPriceCount > 0 && <Button label={`${noPriceCount} active without price`} icon="pi pi-exclamation-triangle" severity="warning" text size="small" onClick={() => { setStatusFilter("noprice"); setCatFilter(""); setQuery(""); }} />}
        <span className="text-xs text-gray-500">{shown.length} of {tests.length} tests</span>
      </div>
      <DataTable value={shown} size="small" stripedRows loading={loading} emptyMessage="No tests configured yet." dataKey="code">
        <Column header="Code" style={{ width: "8rem" }} body={(t) => <span className="font-mono">{t.code}</span>} />
        <Column header="Name" body={(t) => <span>{t.name}{t.source === "starter" && <Tag value="Starter" severity="info" className="ml-2" tooltip="Starter/demo data: review before clinical use" />}</span>} />
        <Column header="Hospital Setup test" body={(t) => t.hmsTestName} />
        <Column header="Category" body={(t) => pathOf(t.categoryCode, lists.categories).department || catName(t.categoryCode)} />
        <Column header="Subcategory" body={(t) => pathOf(t.categoryCode, lists.categories).subcategory || "-"} />
        <Column header="Sample types" body={(t) => (t.sampleRequirements || []).map((r) => r.sampleTypeCode).join(", ")} />
        <Column header="Template" body={(t) => (t.templateCode ? `${t.templateCode} v${t.templateVersion}` : "-")} style={{ width: "9rem" }} />
        <Column header="Price (PKR)" style={{ width: "13rem" }} sortable sortField="price" body={(t) => (t.priceItem ? <span className="font-mono" data-testid={`price-${t.code}`}>{rowHasPrice(t) ? pkr(t.price) : <Tag value="No price set" severity="danger" />}{t.demoPrice && <Tag value="DEMO" severity="warning" className="ml-1" tooltip="Demo price: not an official hospital price" />}{t.fieldPriced && <Tag value={`${Object.keys(t.fieldPrices).length} priced fields`} severity="info" className="ml-1" tooltip="Billed by field: the total is the sum of the field prices (change them in Edit). Reception ticks the fields the doctor advised." />}{!t.fieldPriced && <Button icon="pi pi-pencil" text size="small" tooltip="Edit price" onClick={() => setPriceItem(t.priceItem)} />}</span> : <Tag value="Hospital Setup test missing" severity="danger" />)} />
        <Column header="Version" body={(t) => `v${t.version}`} style={{ width: "5rem" }} />
        <Column header="Status" style={{ width: "8rem" }} body={(t) => <Tag value={t.active ? "Active" : "Draft"} severity={t.active ? "success" : "warning"} />} />
        <Column header="" style={{ width: "5rem" }} body={(t) => <Button icon="pi pi-pencil" text tooltip="Edit" onClick={() => openEdit(t)} />} />
      </DataTable>
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
      <Dialog header="Suggested result dropdowns" visible={!!opts} onHide={() => !opts?.running && setOpts(null)} style={{ width: "40rem", maxWidth: "95vw" }} data-testid="result-options-dialog"
        footer={<div className="flex justify-end gap-2"><Button label={opts?.plan?.changed?.length ? "Cancel" : "Close"} text onClick={() => setOpts(null)} disabled={opts?.running} />{opts?.plan?.changed?.length > 0 && <Button label={`Add dropdowns to ${opts.plan.changed.length} test${opts.plan.changed.length === 1 ? "" : "s"}`} icon="pi pi-check" onClick={runOpts} loading={opts.running} data-testid="result-options-confirm" />}</div>}>
        {opts && (
          <div className="space-y-3 text-sm">
            {opts.plan.changed.length > 0
              ? <p data-testid="result-options-text">These tests ask the technician to <strong>type</strong> findings that are normally chosen from a short list. The fields below will become <strong>dropdowns with test-specific options</strong>; each also lets the technician type a result that is not listed, and the technician can still add a comment. Each change is a <strong>new version</strong> of the template and the test: results already entered are not affected, and you can change or remove any option afterwards in the test editor.</p>
              : <p data-testid="result-options-text">Nothing to do: no test is waiting for suggested options.</p>}
            {opts.plan.changed.length > 0 && (
              <ul className="space-y-1 max-h-72 overflow-y-auto border rounded p-2">
                {opts.plan.changed.map((c) => <li key={c.code}><span className="font-mono text-xs bg-gray-100 rounded px-1 mr-1">{c.code}</span><strong>{c.name}</strong>: {c.fields.map((f) => `${f.label || f.field}${f.action === "default" ? " (pre-selected default)" : ""}`).join(", ")}</li>)}
              </ul>
            )}
            {opts.plan.skipped.length > 0 && <p className="text-gray-600">Not changed: {[...new Set(opts.plan.skipped.map((s) => s.reason))].join("; ")}</p>}
            <p className="text-xs text-gray-500">A field you have already set up is never overwritten, and each test is processed only once. Where a normally absent finding gets a default (for example &quot;Nil&quot;), the technician must confirm it before submitting.</p>
          </div>
        )}
      </Dialog>

      <Dialog header="Price all tests by field" visible={!!bulk} onHide={() => !bulk?.running && setBulk(null)} style={{ width: "34rem", maxWidth: "95vw" }} data-testid="bulk-dialog"
        footer={<div className="flex justify-end gap-2"><Button label={bulk?.plan?.priced?.length ? "Cancel" : "Close"} text onClick={() => setBulk(null)} disabled={bulk?.running} />{bulk?.plan?.priced?.length > 0 && <Button label={`Price ${bulk.plan.priced.length} tests`} icon="pi pi-check" onClick={runBulk} loading={bulk.running} data-testid="bulk-confirm" />}</div>}>
        {bulk && (
          <div className="space-y-3 text-sm">
            {bulk.plan.priced.length > 0
              ? <p data-testid="bulk-text"><strong>{bulk.plan.priced.length} test{bulk.plan.priced.length === 1 ? "" : "s"}</strong> will get equal field prices that add up exactly to their current price (for example {bulk.plan.priced[0].name}: {pkr(bulk.plan.priced[0].total)} over {bulk.plan.priced[0].fields} fields). Billing stays the same until you edit a price. You can edit every field price afterwards.</p>
              : <p data-testid="bulk-text">Nothing to do: no test is waiting for field prices.</p>}
            {bulk.plan.skipped.length > 0 && <p className="text-gray-600">{bulk.plan.skipped.length} test{bulk.plan.skipped.length === 1 ? " is" : "s are"} not changed ({[...new Set(bulk.plan.skipped.map((s) => s.reason))].join("; ")}). A test that already has field prices is never overwritten.</p>}
          </div>
        )}
      </Dialog>
      {lists.removed.length > 0 && <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">Removed from Hospital Setup: {lists.removed.map((r) => `${r.testCode} (${r.hmsTestName})`).join(", ")}. Orders already placed still work; no new orders can be billed.</div>}

      <Dialog header={form?.isNew ? "New test" : `Edit test ${form?.code} (version ${form?.version})`} visible={!!form} onHide={() => setForm(null)} style={{ width: "94vw", maxWidth: "1300px" }}
        footer={<div className="flex items-center justify-between gap-2 w-full">
          <div className="flex items-center gap-2"><InputSwitch checked={!!form?.active} onChange={(e) => patch({ active: e.value })} /><span className="text-sm">Active (the technician can use this test)</span></div>
          <div className="flex gap-2"><Button label="Cancel" text onClick={() => setForm(null)} /><Button label="Save" icon="pi pi-check" onClick={save} /></div></div>}>
        {form && (
          <div className="space-y-4">
            {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div><label className="block text-sm font-medium mb-1">Test code</label><InputText value={form.code} disabled={!form.isNew} onChange={(e) => patch({ code: e.target.value })} className="w-full font-mono" /></div>
              <div className="md:col-span-2"><label className="block text-sm font-medium mb-1">Test name</label><InputText value={form.name} onChange={(e) => patch({ name: e.target.value })} className="w-full" /></div>
              {form.isNew && <div className="md:col-span-3"><SelectButton value={form.priceMode} options={[{ label: "Existing Hospital Setup test", value: "existing" }, { label: "New billable test (name + price)", value: "new" }]} onChange={(e) => e.value && patch({ priceMode: e.value, hmsTestId: "" })} /></div>}
              <div className="md:col-span-2">
                {!addingToSetup && <label className="block text-sm font-medium mb-1">Linked Hospital Setup test (price is read from there)</label>}
                {addingToSetup ? <div className="text-xs text-gray-500">A new billable test named above will be added to Hospital Setup with the price on the right.</div> : form.isNew
                  ? <Dropdown value={form.hmsTestId} options={catalogueOptions} onChange={(e) => { const c = lists.catalogue.find((x) => x.id === e.value); patch({ hmsTestId: e.value, name: form.name || c?.name || "", price: c ? String(c.price) : "", origPrice: c ? c.price : null, confirmZero: false }); }} placeholder={catalogueOptions.length ? "Choose a Hospital Setup test" : "Every Hospital Setup test is already configured"} filter className="w-full" />
                  : <InputText value={form.hmsTestName || form.hmsTestId} disabled className="w-full" />}
              </div>
              {pricing.byField ? (
                <div>
                  <label className="block text-sm font-medium mb-1" htmlFor="test-total-price">Test price (PKR)</label>
                  <InputText id="test-total-price" value={pkr(pricing.fullPrice)} readOnly disabled className="w-full font-mono font-semibold" aria-label="Test price: the sum of the field prices, not editable" data-testid="test-total-price" />
                  <div className="text-xs text-gray-500 mt-1">The sum of the field prices below. It cannot be edited: change the prices of the fields.</div>
                </div>
              ) : (
              <div>
                <label className="block text-sm font-medium mb-1">Test price (PKR){addingToSetup ? " *" : ""}</label>
                <InputText value={form.price} onChange={(e) => patch({ price: e.target.value, confirmZero: false })} className="w-full font-mono" inputMode="decimal" placeholder={addingToSetup ? "e.g. 800" : "unchanged"} />
                {String(form.price || "").trim() !== "" && priceParsed.ok && !priceParsed.zero && <div className="text-xs text-gray-500 mt-1">{pkr(priceParsed.value)}</div>}
                {String(form.price || "").trim() !== "" && !priceParsed.ok && <div className="text-xs text-red-700 mt-1">{priceParsed.error}</div>}
                {priceParsed.ok && priceParsed.zero && <label className="flex items-start gap-2 text-xs text-amber-800 mt-1"><Checkbox checked={!!form.confirmZero} onChange={(e) => patch({ confirmZero: !!e.checked })} /><span>I confirm this test is free (PKR 0).</span></label>}
                <div className="text-xs text-gray-500 mt-1">Or price the fields below: then the test price becomes their sum.</div>
              </div>
              )}
              <div><label className="block text-sm font-medium mb-1">Category</label><Dropdown value={form.categoryCode} options={catOptions} onChange={(e) => patch({ categoryCode: e.value })} placeholder="Choose" className="w-full" /></div>
              <div className="md:col-span-3"><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={form.description} onChange={(e) => patch({ description: e.target.value })} className="w-full" /></div>
              <div className="md:col-span-2"><label className="block text-sm font-medium mb-1">Required sample container (optional)</label><InputText value={form.container} onChange={(e) => patch({ container: e.target.value })} className="w-full" maxLength={200} /></div>
              <div><label className="block text-sm font-medium mb-1">Turnaround time (hours)</label><InputText value={form.turnaroundHours} onChange={(e) => patch({ turnaroundHours: e.target.value })} className="w-full" inputMode="numeric" /></div>
              <div className="md:col-span-3"><label className="block text-sm font-medium mb-1">Collection instructions (optional)</label><InputTextarea value={form.collectionInstructions} onChange={(e) => patch({ collectionInstructions: e.target.value })} rows={2} className="w-full" maxLength={600} /></div>
              <div className="md:col-span-3"><label className="block text-sm font-medium mb-1">Processing method (optional)</label><InputText value={form.processingMethod} onChange={(e) => patch({ processingMethod: e.target.value })} className="w-full" maxLength={300} /></div>
              <div className="md:col-span-3"><label className="block text-sm font-medium mb-1">Sample types this test needs (one sample of each; a sample may serve several tests of an order)</label><MultiSelect value={form.sampleTypeCodes} options={typeOptions} onChange={(e) => patch({ sampleTypeCodes: e.value })} display="chip" placeholder="Choose sample type(s)" className="w-full" /></div>
              <div className="md:col-span-2"><label className="block text-sm font-medium mb-1">Result template</label><Dropdown value={form.templateCode} options={tplOptions} onChange={(e) => pickTemplate(e.value)} placeholder="Choose a template" showClear className="w-full" /></div>
              <div><label className="block text-sm font-medium mb-1">Template version</label><Dropdown value={form.templateVersion} options={versionOptions} onChange={(e) => patch({ templateVersion: e.value })} disabled={!form.templateCode} className="w-full" />
                {tplHead && form.templateVersion && form.templateVersion < tplHead.version && <div className="text-xs text-amber-700 mt-1">A newer template version exists. This test keeps v{form.templateVersion} until you choose another.</div>}</div>
            </div>

            {fields.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center justify-between"><h4 className="font-semibold">Field settings for this test</h4><Button label={preview ? "Hide preview" : "Preview form"} icon="pi pi-eye" text onClick={() => setPreview((p) => !p)} /></div>
                <div className="rounded border p-3 space-y-2" style={{ background: "#f0f9ff", borderColor: "#e2e8f0" }} data-testid="field-pricing-panel">
                  <div className="font-semibold text-sm">Pricing by field</div>
                  <p className="text-xs text-gray-600">Type a price in a field's <b>Price (PKR)</b> box and that field becomes orderable at registration: every priced field starts ticked, the receptionist can untick any of them, and the patient is billed for the ticked fields. A field with no price is not offered and the technician is not asked for it (0 = free but still offered). A test with no priced field is billed as a whole at its Hospital Setup price.</p>
                  {pricing.byField ? (
                    <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
                      <div><div className="text-xs text-gray-500">Priced fields</div><div className="font-mono font-semibold" data-testid="priced-count">{pricing.pricedCount} of {pricing.fieldCount}</div></div>
                      <div><div className="text-xs text-gray-500">Full test price</div><div className="font-mono font-semibold" data-testid="full-price">{pkr(pricing.fullPrice)}</div><div className="text-xs text-gray-500">all priced fields</div></div>
                      <div className="flex flex-col gap-1">
                        <label htmlFor="min-pct" className="text-sm font-medium">Minimum price (% of the full test price)</label>
                        <div className="flex items-center gap-2">
                          <InputText id="min-pct" inputMode="decimal" value={form.minPct} onChange={(e) => patch({ minPct: e.target.value })} maxLength={7} autoComplete="off" placeholder="not set"
                            className={`w-24 text-right ${pricing.minError ? "p-invalid" : ""}`} aria-label="Minimum price percentage" aria-invalid={!!pricing.minError} />
                          <span className="text-sm text-gray-600">%</span>
                        </div>
                        {pricing.minError ? <small className="text-red-600" role="alert">{pricing.minError}</small> : <small className="text-gray-500">0 = no minimum. If the ticked fields cost less than this, the patient pays the minimum.</small>}
                      </div>
                      <div><div className="text-xs text-gray-500">Minimum test price</div><div className="font-mono font-semibold" data-testid="min-price">{pkr(pricing.minPrice)}</div><div className="text-xs text-gray-500">{pricing.minPercent}% of {pkr(pricing.fullPrice)}</div></div>
                    </div>
                  ) : <div className="text-xs text-gray-500" data-testid="no-priced-fields">No field has a price yet: this test is billed as a whole.</div>}
                </div>
                {fields.map((f) => <FieldSettings key={f.code} field={f} ui={form.ui[f.code] || toUiFieldConfig({})} onChange={(u) => patch({ ui: { ...form.ui, [f.code]: u } })} price={(form.prices || {})[f.code] ?? ""} priceError={priceErrs[f.code] || ""} onPrice={(text) => setPrice(f.code, text)} />)}
              </div>
            )}
            {preview && tplDef && <div><h4 className="font-semibold mb-2">Preview (what the technician will see)</h4><FormRenderer definition={tplDef} fieldConfig={builtConfig} /></div>}
          </div>
        )}
      </Dialog>
    </div>
  );
};
