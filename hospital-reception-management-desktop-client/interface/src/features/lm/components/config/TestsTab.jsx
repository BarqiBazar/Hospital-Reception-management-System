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
import { fieldsOf, isNumericType, typeLabel } from "../../utils/templateHelpers";
import { buildTestBody, fromUiFieldConfigs, toUiFieldConfig, toUiFieldConfigs } from "../../utils/testConfigHelpers";
import { flattenTree } from "../../utils/categoryTree";
import { PriceEditDialog } from "./PriceEditDialog";
import { STATUS_FILTERS, filterTests, hasPrice, joinTests, parsePrice, pathOf, pkr } from "../../utils/priceListHelpers";

const GENDERS = [{ label: "Any gender", value: "any" }, { label: "Male", value: "male" }, { label: "Female", value: "female" }];
const emptyRange = () => ({ gender: "any", ageMinYears: "", ageMaxYears: "", low: "", high: "", text: "", criticalLow: "", criticalHigh: "", provisional: true, basis: "" });

/** One template field's test-specific settings: label, unit, decimals, limits, options, text note, age/gender ranges. */
const FieldSettings = ({ field, ui, onChange }) => {
  const numeric = isNumericType(field.type);
  const set = (patch) => onChange({ ...ui, ...patch });
  const setRange = (i, patch) => set({ ranges: ui.ranges.map((r, j) => (j === i ? { ...r, ...patch } : r)) });
  return (
    <div className="border rounded p-3 space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-mono text-xs bg-gray-100 rounded px-1">{field.code}</span>
        <span className="font-medium">{field.label || field.code}</span>
        <Tag value={typeLabel(field.type)} severity="info" />{field.required && <Tag value="Required" severity="secondary" />}
      </div>
      <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
        <div className="md:col-span-2"><label className="block text-xs text-gray-500">Label shown for this test (optional)</label><InputText value={ui.label} onChange={(e) => set({ label: e.target.value })} className="w-full" /></div>
        {numeric && <div><label className="block text-xs text-gray-500">Unit</label><InputText value={ui.unit} onChange={(e) => set({ unit: e.target.value })} className="w-full" maxLength={20} /></div>}
        {(field.type === "decimal" || field.type === "percentage") && <div><label className="block text-xs text-gray-500">Decimal places</label><InputText value={ui.precision} onChange={(e) => set({ precision: e.target.value })} className="w-full" inputMode="numeric" /></div>}
        {numeric && <div><label className="block text-xs text-gray-500">Lowest allowed value</label><InputText value={ui.min} onChange={(e) => set({ min: e.target.value })} className="w-full" inputMode="decimal" /></div>}
        {numeric && <div><label className="block text-xs text-gray-500">Highest allowed value</label><InputText value={ui.max} onChange={(e) => set({ max: e.target.value })} className="w-full" inputMode="decimal" /></div>}
        {field.type === "text" && <div><label className="block text-xs text-gray-500">Maximum length</label><InputText value={ui.maxLength} onChange={(e) => set({ maxLength: e.target.value })} className="w-full" inputMode="numeric" /></div>}
      </div>
      {(field.type === "dropdown" || field.type === "multiselect") && (
        <div><label className="block text-xs text-gray-500">Options (one per line)</label><InputTextarea value={ui.optionsText} onChange={(e) => set({ optionsText: e.target.value })} rows={4} className="w-full" /></div>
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
  const noPriceCount = rows.filter((t) => t.active && !hasPrice(t.price)).length;

  const openNew = () => { setError(""); setPreview(false); setForm({ isNew: true, priceMode: "existing", price: "", confirmZero: false, origPrice: null, code: "", name: "", description: "", container: "", collectionInstructions: "", processingMethod: "", turnaroundHours: "", categoryCode: "", hmsTestId: "", sampleTypeCodes: [], templateCode: "", templateVersion: null, ui: {}, active: false, version: null }); };
  const openEdit = (t) => {
    setError(""); setPreview(false);
    const cat = lists.catalogue.find((x) => x.id === t.hmsTestId);
    setForm({ isNew: false, priceMode: "existing", price: cat ? String(cat.price) : "", confirmZero: false, origPrice: cat ? cat.price : null, code: t.code, name: t.name, description: t.description || "", container: t.container || "", collectionInstructions: t.collectionInstructions || "", processingMethod: t.processingMethod || "", turnaroundHours: t.turnaroundHours ?? "", categoryCode: t.categoryCode || "", hmsTestId: t.hmsTestId, hmsTestName: t.hmsTestName, sampleTypeCodes: (t.sampleRequirements || []).map((r) => r.sampleTypeCode), templateCode: t.templateCode || "", templateVersion: t.templateVersion || null, ui: toUiFieldConfigs(t.fieldConfig), active: !!t.active, version: t.version });
  };
  const patch = (p) => setForm((f) => ({ ...f, ...p }));
  const pickTemplate = (code) => { const h = lists.templates.find((t) => t.code === code); patch({ templateCode: code, templateVersion: h ? h.version : null, ui: {} }); };

  const priceParsed = parsePrice(form?.price);
  const addingToSetup = !!form && form.isNew && form.priceMode === "new";
  const save = async () => {
    setError("");
    try {
      // Price rules (Hospital Setup stores it): required for a new billable test; for an existing one an empty box leaves the price alone; 0 must be confirmed.
      const wantsPrice = addingToSetup || String(form.price || "").trim() !== "";
      if (wantsPrice && !priceParsed.ok) { setError(priceParsed.error); return; }
      if (wantsPrice && priceParsed.zero && !form.confirmZero) { setError("A price of 0 makes this test free. Tick the confirmation under the price to save it."); return; }
      let hmsTestId = form.hmsTestId;
      if (addingToSetup) {
        if (!form.name.trim()) { setError("Enter the test name."); return; }
        hmsTestId = (await lmApi.config.addCatalogueItem(form.name.trim(), priceParsed.value, priceParsed.zero)).id;       // creates the billable test (name + price) in Hospital Setup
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
  const catName = (code) => (lists.categories.find((c) => c.code === code) || {}).name || code;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Configure each test billed in Hospital Setup: category, sample type(s), result template and its field settings. Add a new billable test with its price in the form below (or pick one already in Hospital Setup). The price is stored in Hospital Setup, the number billing uses; change it any time with the pencil in the Price column. Visits already billed keep their old price.</p>
        <Button label="New test" icon="pi pi-plus" onClick={openNew} />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="p-input-icon-left"><i className="pi pi-search" /><InputText value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search name or code" className="w-64" /></span>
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
        <Column header="Price (PKR)" style={{ width: "13rem" }} sortable sortField="price" body={(t) => (t.priceItem ? <span className="font-mono">{hasPrice(t.price) ? pkr(t.price) : <Tag value="No price set" severity="danger" />}{t.demoPrice && <Tag value="DEMO" severity="warning" className="ml-1" tooltip="Demo price: not an official hospital price" />}<Button icon="pi pi-pencil" text size="small" tooltip="Edit price" onClick={() => setPriceItem(t.priceItem)} /></span> : <Tag value="Hospital Setup test missing" severity="danger" />)} />
        <Column header="Version" body={(t) => `v${t.version}`} style={{ width: "5rem" }} />
        <Column header="Status" style={{ width: "8rem" }} body={(t) => <Tag value={t.active ? "Active" : "Draft"} severity={t.active ? "success" : "warning"} />} />
        <Column header="" style={{ width: "5rem" }} body={(t) => <Button icon="pi pi-pencil" text tooltip="Edit" onClick={() => openEdit(t)} />} />
      </DataTable>
      <PriceEditDialog item={priceItem} onHide={() => setPriceItem(null)} onSaved={load} />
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
              <div>
                <label className="block text-sm font-medium mb-1">Test price (PKR){addingToSetup ? " *" : ""}</label>
                <InputText value={form.price} onChange={(e) => patch({ price: e.target.value, confirmZero: false })} className="w-full font-mono" inputMode="decimal" placeholder={addingToSetup ? "e.g. 800" : "unchanged"} />
                {String(form.price || "").trim() !== "" && priceParsed.ok && !priceParsed.zero && <div className="text-xs text-gray-500 mt-1">{pkr(priceParsed.value)}</div>}
                {String(form.price || "").trim() !== "" && !priceParsed.ok && <div className="text-xs text-red-700 mt-1">{priceParsed.error}</div>}
                {priceParsed.ok && priceParsed.zero && <label className="flex items-start gap-2 text-xs text-amber-800 mt-1"><Checkbox checked={!!form.confirmZero} onChange={(e) => patch({ confirmZero: !!e.checked })} /><span>I confirm this test is free (PKR 0).</span></label>}
              </div>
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
                {fields.map((f) => <FieldSettings key={f.code} field={f} ui={form.ui[f.code] || toUiFieldConfig({})} onChange={(u) => patch({ ui: { ...form.ui, [f.code]: u } })} />)}
              </div>
            )}
            {preview && tplDef && <div><h4 className="font-semibold mb-2">Preview (what the technician will see)</h4><FormRenderer definition={tplDef} fieldConfig={builtConfig} /></div>}
          </div>
        )}
      </Dialog>
    </div>
  );
};
