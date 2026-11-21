import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputTextarea } from "primereact/inputtextarea";
import { Dropdown } from "primereact/dropdown";
import { MultiSelect } from "primereact/multiselect";
import { InputSwitch } from "primereact/inputswitch";
import { Checkbox } from "primereact/checkbox";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText } from "../../api/lmApi";
import { FormRenderer } from "../FormRenderer";
import { fieldsOf, isNumericType, parseOptions, typeLabel } from "../../utils/templateHelpers";
import { OPTION_SHORTCUTS, applyOptionShortcut, buildTestBody, fromUiFieldConfigs, toUiFieldConfig, toUiFieldConfigs } from "../../utils/testConfigHelpers";
import { flattenTree } from "../../utils/categoryTree";

const GENDERS = [{ label: "Any gender", value: "any" }, { label: "Male", value: "male" }, { label: "Female", value: "female" }];
const emptyRange = () => ({ gender: "any", ageMinYears: "", ageMaxYears: "", low: "", high: "", text: "" });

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
            <thead><tr className="text-left text-xs text-gray-500"><th className="w-36">Gender</th><th>Age from</th><th>Age up to</th>{numeric && <th>Low</th>}{numeric && <th>High</th>}<th>Text note</th><th className="w-10" /></tr></thead>
            <tbody>
              {ui.ranges.map((r, i) => (
                <tr key={i}>
                  <td className="pr-1 py-0.5"><Dropdown value={r.gender} options={GENDERS} onChange={(e) => setRange(i, { gender: e.value })} className="w-full" /></td>
                  <td className="pr-1"><InputText value={r.ageMinYears} onChange={(e) => setRange(i, { ageMinYears: e.target.value })} className="w-full" inputMode="decimal" /></td>
                  <td className="pr-1"><InputText value={r.ageMaxYears} onChange={(e) => setRange(i, { ageMaxYears: e.target.value })} className="w-full" inputMode="decimal" /></td>
                  {numeric && <td className="pr-1"><InputText value={r.low} onChange={(e) => setRange(i, { low: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  {numeric && <td className="pr-1"><InputText value={r.high} onChange={(e) => setRange(i, { high: e.target.value })} className="w-full" inputMode="decimal" /></td>}
                  <td className="pr-1"><InputText value={r.text} onChange={(e) => setRange(i, { text: e.target.value })} className="w-full" /></td>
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

  const openNew = () => { setError(""); setPreview(false); setForm({ isNew: true, code: "", name: "", description: "", categoryCode: "", hmsTestId: "", sampleTypeCodes: [], templateCode: "", templateVersion: null, ui: {}, active: false, version: null }); };
  const openEdit = (t) => {
    setError(""); setPreview(false);
    setForm({ isNew: false, code: t.code, name: t.name, description: t.description || "", categoryCode: t.categoryCode || "", hmsTestId: t.hmsTestId, hmsTestName: t.hmsTestName, sampleTypeCodes: (t.sampleRequirements || []).map((r) => r.sampleTypeCode), templateCode: t.templateCode || "", templateVersion: t.templateVersion || null, ui: toUiFieldConfigs(t.fieldConfig), active: !!t.active, version: t.version });
  };
  const patch = (p) => setForm((f) => ({ ...f, ...p }));
  const pickTemplate = (code) => { const h = lists.templates.find((t) => t.code === code); patch({ templateCode: code, templateVersion: h ? h.version : null, ui: {} }); };

  const save = async () => {
    setError("");
    try {
      const body = buildTestBody(form, fields);
      if (form.isNew) await lmApi.config.create("tests", body); else await lmApi.config.update("tests", form.code, body);
      setForm(null); await load();
    } catch (e) { setError(errorText(e)); }
  };

  const builtConfig = form ? fromUiFieldConfigs(fields, form.ui) : {};
  const catName = (code) => (lists.categories.find((c) => c.code === code) || {}).name || code;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Configure each test billed in Hospital Setup: category, sample type(s), result template and its field settings. Add a new test to Hospital Setup first (with its price), then configure it here. Prices are never stored here.</p>
        <Button label="New test" icon="pi pi-plus" onClick={openNew} />
      </div>
      <DataTable value={tests} size="small" stripedRows loading={loading} emptyMessage="No tests configured yet." dataKey="code">
        <Column header="Code" style={{ width: "8rem" }} body={(t) => <span className="font-mono">{t.code}</span>} />
        <Column field="name" header="Name" />
        <Column header="Hospital Setup test" body={(t) => t.hmsTestName} />
        <Column header="Category" body={(t) => catName(t.categoryCode)} />
        <Column header="Sample types" body={(t) => (t.sampleRequirements || []).map((r) => r.sampleTypeCode).join(", ")} />
        <Column header="Template" body={(t) => (t.templateCode ? `${t.templateCode} v${t.templateVersion}` : "-")} style={{ width: "9rem" }} />
        <Column header="Version" body={(t) => `v${t.version}`} style={{ width: "5rem" }} />
        <Column header="Status" style={{ width: "8rem" }} body={(t) => <Tag value={t.active ? "Active" : "Draft"} severity={t.active ? "success" : "warning"} />} />
        <Column header="" style={{ width: "5rem" }} body={(t) => <Button icon="pi pi-pencil" text tooltip="Edit" onClick={() => openEdit(t)} />} />
      </DataTable>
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
              <div className="md:col-span-2">
                <label className="block text-sm font-medium mb-1">Linked Hospital Setup test (price is read from there)</label>
                {form.isNew
                  ? <Dropdown value={form.hmsTestId} options={catalogueOptions} onChange={(e) => { const c = lists.catalogue.find((x) => x.id === e.value); patch({ hmsTestId: e.value, name: form.name || c?.name || "" }); }} placeholder={catalogueOptions.length ? "Choose a Hospital Setup test" : "Every Hospital Setup test is already configured"} filter className="w-full" />
                  : <InputText value={form.hmsTestName || form.hmsTestId} disabled className="w-full" />}
              </div>
              <div><label className="block text-sm font-medium mb-1">Category</label><Dropdown value={form.categoryCode} options={catOptions} onChange={(e) => patch({ categoryCode: e.value })} placeholder="Choose" className="w-full" /></div>
              <div className="md:col-span-3"><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={form.description} onChange={(e) => patch({ description: e.target.value })} className="w-full" /></div>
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
