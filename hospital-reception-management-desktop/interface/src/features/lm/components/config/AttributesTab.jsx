import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Dropdown } from "primereact/dropdown";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { InputSwitch } from "primereact/inputswitch";
import { MultiSelect } from "primereact/multiselect";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorText, errorField } from "../../api/lmApi";
import { flattenTree } from "../../utils/categoryTree";
import { fieldsOf } from "../../utils/templateHelpers";
import { pathOf, pkr } from "../../utils/priceListHelpers";
import { attributeSummary, describeAttributeFields, suggestCode, validateAttributeForm } from "../../utils/attributeHelpers";
import { parsePercent, percentOf, testPrices } from "../../utils/labCharge";

const EMPTY = { name: "", code: "", price: null, fieldCodes: [], active: true };

/**
 * Test attributes and their prices (Super Admin). Pick a test, then add / edit / delete its attributes. A test with at least one
 * ACTIVE attribute is billed by attribute (the receptionist ticks the attributes the doctor advised); a test without active
 * attributes keeps its whole-test price from Hospital Setup. Attributes are NOT result-template fields: each attribute is mapped to
 * the template fields the technician enters for it.
 */
export const AttributesTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [tests, setTests] = useState([]);
  const [cats, setCats] = useState([]);
  const [all, setAll] = useState([]);                 // every attribute of the hospital (for counts)
  const [testCode, setTestCode] = useState("");
  const [fields, setFields] = useState([]);           // result fields of the selected test's template
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [dlg, setDlg] = useState(null);               // { mode: "add" | "edit", form, rev }
  const [errors, setErrors] = useState({});
  const [saving, setSaving] = useState(false);
  const [removing, setRemoving] = useState(null);     // attribute awaiting delete confirmation
  const [minInput, setMinInput] = useState("");       // the minimum-price percentage as typed (text, read on every keystroke)
  const [minError, setMinError] = useState("");
  const [savingMin, setSavingMin] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [t, c, a] = await Promise.all([lmApi.config.list("tests"), lmApi.config.list("categories"), lmApi.config.attributes()]);
      setTests(t.tests || []); setCats(c.categories || []); setAll(a); setLoadError("");
    } catch (e) { setLoadError(errorText(e, "Could not load tests and attributes.")); } finally { setLoading(false); }
  }, []);
  useEffect(() => { load(); }, [load]);

  const test = useMemo(() => tests.find((t) => t.code === testCode) || null, [tests, testCode]);
  const mine = useMemo(() => all.filter((a) => a.testCode === testCode).sort((a, b) => (a.sortOrder || 0) - (b.sortOrder || 0)), [all, testCode]);
  const summary = attributeSummary(mine);

  // Minimum price: the percentage saved on the test, the one being typed, and the prices each gives (server-side the same rule is applied at billing).
  const savedPct = percentOf(test && test.minPricePercent);
  useEffect(() => { setMinInput(test ? String(percentOf(test.minPricePercent)) : ""); setMinError(""); }, [test && test.code, test && test.minPricePercent]);   // eslint-disable-line react-hooks/exhaustive-deps
  // The field is plain text, read on EVERY keystroke (a number box only commits on blur, so Enter / an immediate click on Save would do nothing).
  const typed = (() => {
    if (String(minInput).trim() === "") return { error: "Enter the minimum price percentage (0 to 100)." };
    try { return { value: parsePercent(minInput) }; } catch (e) { return { error: e.message }; }
  })();
  const typedPct = typed.value === undefined ? null : typed.value;
  const shownPct = typedPct === null ? savedPct : typedPct;
  const prices = testPrices(mine.filter((a) => a.active), shownPct);
  const minDirty = typedPct !== null && typedPct !== savedPct;

  // The template fields this test's results use, so an attribute can be mapped to them.
  useEffect(() => {
    let alive = true;
    setFields([]);
    if (!test || !test.templateCode || !test.templateVersion) return undefined;
    lmApi.config.templateVersion(test.templateCode, test.templateVersion)
      .then((v) => { if (alive) setFields(fieldsOf(v.definition)); })
      .catch((e) => { if (alive) showGlobalToast({ severity: "error", summary: "Result template", detail: errorText(e), life: 5000 }); });
    return () => { alive = false; };
  }, [test, showGlobalToast]);

  const countOf = useMemo(() => {
    const m = new Map();
    for (const a of all) { const s = m.get(a.testCode) || { n: 0, active: 0 }; s.n += 1; if (a.active) s.active += 1; m.set(a.testCode, s); }
    return m;
  }, [all]);
  const testOptions = useMemo(() => {
    const order = new Map(flattenTree(cats).map((c, i) => [c.code, i]));
    return [...tests].sort((a, b) => (order.get(a.categoryCode) ?? 999) - (order.get(b.categoryCode) ?? 999) || a.name.localeCompare(b.name)).map((t) => {
      const p = pathOf(t.categoryCode, cats); const n = countOf.get(t.code);
      // NOTE: the option field must not be called `group`: PrimeReact uses that name internally to flag group headers.
      return { label: `${t.name} (${t.code})`, value: t.code, path: [p.department, p.subcategory].filter(Boolean).join(" › ") || "No category", count: n ? n.active : 0, inactive: !t.active };
    });
  }, [tests, cats, countOf]);
  const fieldOptions = fields.map((f) => ({ label: `${f.label || f.code} (${f.code})`, value: f.code }));

  const open = (mode, a) => {
    setErrors({});
    setDlg(mode === "edit" ? { mode, rev: a.rev, form: { name: a.name, code: a.code, price: a.price, fieldCodes: a.fieldCodes || [], active: a.active } } : { mode, form: { ...EMPTY } });
  };
  // Editing a field clears its own validation message straight away (it is checked again on Save).
  const setForm = (patch) => { setDlg((d) => ({ ...d, form: { ...d.form, ...patch } })); setErrors((e) => { const n = { ...e }; for (const k of Object.keys(patch)) delete n[k]; return n; }); };

  const save = async () => {
    const f = dlg.form; const editing = dlg.mode === "edit";
    const errs = validateAttributeForm(f, { editing });
    setErrors(errs);
    if (Object.keys(errs).length) return;
    setSaving(true);
    try {
      const body = { name: f.name.trim(), price: Number(f.price), fieldCodes: f.fieldCodes, active: f.active };
      if (editing) await lmApi.config.updateAttribute(testCode, f.code, { ...body, expectedRev: dlg.rev });
      else await lmApi.config.createAttribute(testCode, { ...body, code: f.code.trim() });
      showGlobalToast({ severity: "success", summary: editing ? "Attribute saved" : "Attribute added", detail: `${f.name.trim()} — ${pkr(Number(f.price))}`, life: 3500 });
      setDlg(null); await load();
    } catch (e) {
      const field = errorField(e);
      if (field && ["name", "code", "price", "fieldCodes"].includes(field)) setErrors({ [field]: errorText(e) });
      else showGlobalToast({ severity: "error", summary: "Could not save the attribute", detail: errorText(e), life: 7000 });
      if (e?.response?.status === 409 && !field) await load();
    } finally { setSaving(false); }
  };

  const remove = async () => {
    setSaving(true);
    try {
      await lmApi.config.deleteAttribute(testCode, removing.code);
      showGlobalToast({ severity: "success", summary: "Attribute deleted", detail: removing.name, life: 3500 });
      setRemoving(null); await load();
    } catch (e) { showGlobalToast({ severity: "error", summary: "Could not delete", detail: errorText(e), life: 7000 }); } finally { setSaving(false); }
  };

  const saveMin = async () => {
    if (typed.error) { setMinError(typed.error); return; }
    const value = typed.value;
    setSavingMin(true);
    try {
      const out = await lmApi.config.setMinPrice(testCode, value, test._rev);
      showGlobalToast({ severity: "success", summary: "Minimum price saved", detail: `${test.name}: ${out.minPricePercent}% of ${pkr(out.fullPrice)} = ${pkr(out.minPrice)}`, life: 4000 });
      await load();
    } catch (e) {
      const field = errorField(e);
      if (field === "minPricePercent") setMinError(errorText(e)); else showGlobalToast({ severity: "error", summary: "Could not save the minimum price", detail: errorText(e), life: 7000 });
      if (e?.response?.status === 409) await load();
    } finally { setSavingMin(false); }
  };

  const toggleActive = async (a) => {
    try { await lmApi.config.updateAttribute(testCode, a.code, { active: !a.active, expectedRev: a.rev }); await load(); }
    catch (e) { showGlobalToast({ severity: "error", summary: a.active ? "Could not switch off" : "Could not switch on", detail: errorText(e), life: 7000 }); await load(); }
  };

  const move = async (index, delta) => {
    const codes = mine.map((a) => a.code); const j = index + delta;
    if (j < 0 || j >= codes.length) return;
    [codes[index], codes[j]] = [codes[j], codes[index]];
    try { await lmApi.config.reorderAttributes(testCode, codes); await load(); } catch (e) { showGlobalToast({ severity: "error", summary: "Could not reorder", detail: errorText(e), life: 6000 }); }
  };

  const groupTemplate = (o) => <span className="font-semibold text-xs text-gray-600">{o.groupLabel}</span>;
  const itemTemplate = (o) => <span className="flex items-center justify-between gap-3 w-full"><span className={o.inactive ? "text-gray-400" : ""}>{o.label}</span>{o.count > 0 && <Tag value={`${o.count} attr.`} severity="info" />}</span>;
  const grouped = useMemo(() => {
    const m = new Map();
    for (const o of testOptions) { if (!m.has(o.path)) m.set(o.path, []); m.get(o.path).push(o); }
    return [...m.entries()].map(([groupLabel, items]) => ({ groupLabel, items }));
  }, [testOptions]);

  if (loading && !tests.length) return <div className="p-4 text-sm text-gray-500" role="status"><i className="pi pi-spin pi-spinner mr-2" />Loading tests and attributes…</div>;
  if (loadError) return <div className="p-3 rounded bg-red-50 text-red-700 text-sm flex items-center justify-between">{loadError}<Button label="Try again" size="small" outlined onClick={load} /></div>;
  if (!tests.length) return <div className="p-4 rounded bg-gray-50 text-gray-600 text-sm">No laboratory tests are configured yet. Add a test in the <strong>Tests</strong> tab first, then come back to define its attributes and prices.</div>;

  return (
    <div className="space-y-4">
      <p className="text-sm text-gray-500">Give a test attributes (for example the individual items of a panel), each with its own price. Reception then ticks only the attributes the doctor advised and is billed their sum. A test with no active attribute stays priced as a whole from Hospital Setup.</p>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="attr-test" className="text-sm font-medium">Test</label>
        <Dropdown inputId="attr-test" value={testCode} onChange={(e) => setTestCode(e.value)} options={grouped} optionLabel="label" optionGroupLabel="groupLabel" optionGroupChildren="items" optionValue="value"
          optionGroupTemplate={groupTemplate} itemTemplate={itemTemplate} filter filterBy="label" filterPlaceholder="Search tests" placeholder="Choose a test" className="w-full md:w-[26rem]" emptyFilterMessage="No test matches" />
        <Button icon="pi pi-refresh" text onClick={load} loading={loading} tooltip="Reload" aria-label="Reload" />
      </div>

      {!test && <div className="p-6 text-center text-sm text-gray-500 border border-dashed rounded-lg">Choose a test above to see and edit its attributes.</div>}

      {test && (
        <div className="border rounded-lg overflow-hidden" style={{ borderColor: "#e2e8f0" }}>
          <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3" style={{ background: "#f8fafc", borderBottom: "1px solid #e2e8f0" }}>
            <div>
              <div className="font-semibold">{test.name} <span className="text-xs font-mono text-gray-500">{test.code}</span> {!test.active && <Tag value="Inactive test" severity="warning" />}</div>
              <div className="text-xs text-gray-500">Result template: {test.templateCode ? `${test.templateCode} v${test.templateVersion}` : "none"}</div>
            </div>
            <div className="flex items-center gap-3">
              {summary.byAttribute
                ? <span className="text-sm"><Tag value="Billed by attribute" severity="success" /> <span className="ml-2">all active attributes: <strong className="font-mono">{pkr(summary.total)}</strong></span></span>
                : <Tag value="Billed as a whole test (Hospital Setup price)" severity="secondary" />}
              <Button label="Add attribute" icon="pi pi-plus" size="small" onClick={() => open("add")} disabled={!test.templateCode} tooltip={test.templateCode ? undefined : "Give the test a result template first"} />
            </div>
          </div>

          {mine.length > 0 && (
            <div className="px-4 py-3" style={{ background: "#f0f9ff", borderBottom: "1px solid #e2e8f0" }} data-testid="min-price-panel">
              <div className="flex flex-wrap items-start gap-x-8 gap-y-3">
                <div className="flex flex-col gap-1">
                  <label htmlFor="min-pct" className="text-sm font-medium">Minimum price (% of the full test price)</label>
                  <div className="flex items-center gap-2">
                    <InputText id="min-pct" inputMode="decimal" value={minInput} onChange={(e) => { setMinInput(e.target.value); setMinError(""); }} maxLength={7} autoComplete="off"
                      className={`w-24 text-right ${typed.error || minError ? "p-invalid" : ""}`} aria-label="Minimum price percentage" aria-invalid={!!(typed.error || minError)}
                      onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); if (minDirty && !savingMin) saveMin(); } }} />
                    <span className="text-sm text-gray-600">%</span>
                    <Button label="Save" icon="pi pi-check" size="small" onClick={saveMin} disabled={!minDirty || savingMin} loading={savingMin} />
                    {String(minInput) !== String(savedPct) && <Button label="Reset" size="small" text onClick={() => { setMinInput(String(savedPct)); setMinError(""); }} />}
                  </div>
                  {typed.error || minError ? <small className="text-red-600" role="alert">{minError || typed.error}</small> : <small className="text-gray-500">0 = no minimum. If the attributes the doctor advises cost less than this, the patient pays the minimum.</small>}
                </div>
                <div><div className="text-xs text-gray-500">Full test price</div><div className="font-mono font-semibold" data-testid="full-price">{pkr(prices.fullPrice)}</div><div className="text-xs text-gray-500">all active attributes</div></div>
                <div><div className="text-xs text-gray-500">Minimum percentage</div><div className="font-mono font-semibold" data-testid="min-percent">{shownPct}%</div><div className="text-xs text-gray-500">{minDirty ? "typed, not saved yet" : "saved"}</div></div>
                <div><div className="text-xs text-gray-500">Minimum test price</div><div className="font-mono font-semibold" data-testid="min-price">{pkr(prices.minPrice)}</div><div className="text-xs text-gray-500">{shownPct}% of {pkr(prices.fullPrice)}</div></div>
              </div>
            </div>
          )}

          {!test.templateCode && <div className="p-3 text-sm bg-amber-50 text-amber-800">This test has no result template yet, so attributes cannot be mapped to result fields. Choose a template in the Tests tab.</div>}
          {mine.length === 0 && test.templateCode && (
            <div className="p-6 text-center text-sm text-gray-500">
              <i className="pi pi-list text-2xl mb-2 block text-gray-400" />No attributes yet. This test is billed as a whole. Add attributes to price its parts separately.
            </div>
          )}
          {mine.length > 0 && (
            <>
              {!summary.byAttribute && <div className="p-3 text-sm bg-amber-50 text-amber-800">All attributes are switched off, so this test is still billed as a whole. Switch at least one on to bill by attribute.</div>}
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead><tr className="text-left text-xs text-gray-500" style={{ background: "#fff" }}>
                    <th className="px-3 py-2 w-20">Order</th><th>Attribute</th><th>Result input (type, unit, reference range)</th><th className="text-right">Price (PKR)</th><th className="text-center w-24">Active</th><th className="w-28 text-right pr-3">Actions</th>
                  </tr></thead>
                  <tbody>
                    {mine.map((a, i) => (
                      <tr key={a.code} className={`border-t ${a.active ? "" : "text-gray-400"}`}>
                        <td className="px-3 py-2 whitespace-nowrap">
                          <Button icon="pi pi-arrow-up" text rounded size="small" onClick={() => move(i, -1)} disabled={i === 0} aria-label={`Move ${a.name} up`} />
                          <Button icon="pi pi-arrow-down" text rounded size="small" onClick={() => move(i, 1)} disabled={i === mine.length - 1} aria-label={`Move ${a.name} down`} />
                        </td>
                        <td><div className="font-medium">{a.name}</div><div className="text-xs font-mono text-gray-500">{a.code}</div></td>
                        <td className="py-1">{(a.fieldCodes || []).length
                          ? describeAttributeFields(a, fields, test.fieldConfig).map((f) => (
                            <div key={f.code} className="text-xs leading-snug mb-0.5">
                              <span className="font-medium">{f.label}</span>
                              <span className="text-gray-500"> · {[f.typeLabel, f.unit && `unit ${f.unit}`, f.range && `range ${f.range}`].filter(Boolean).join(" · ")}</span>
                            </div>))
                          : <Tag value="No result field" severity="warning" />}</td>
                        <td className="text-right font-mono">{pkr(a.price).replace("PKR ", "")}</td>
                        <td className="text-center"><InputSwitch checked={a.active} onChange={() => toggleActive(a)} aria-label={`${a.name} active`} /></td>
                        <td className="text-right pr-3 whitespace-nowrap">
                          <Button icon="pi pi-pencil" text rounded onClick={() => open("edit", a)} tooltip="Edit" aria-label={`Edit ${a.name}`} />
                          <Button icon="pi pi-trash" text rounded severity="danger" onClick={() => setRemoving(a)} tooltip="Delete" aria-label={`Delete ${a.name}`} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                  <tfoot><tr className="border-t font-semibold" style={{ background: "#f8fafc" }}><td colSpan={3} className="px-3 py-2 text-right">Total of active attributes</td><td className="text-right font-mono py-2">{pkr(summary.total).replace("PKR ", "")}</td><td colSpan={2} /></tr></tfoot>
                </table>
              </div>
            </>
          )}
        </div>
      )}

      <Dialog header={dlg?.mode === "edit" ? "Edit attribute" : "Add attribute"} visible={!!dlg} onHide={() => !saving && setDlg(null)} closeOnEscape={false} style={{ width: "32rem", maxWidth: "95vw" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setDlg(null)} disabled={saving} /><Button label="Save" icon="pi pi-check" onClick={save} loading={saving} /></div>}>
        {dlg && (
          <div className="space-y-4">
            {dlg.mode === "add" && !summary.byAttribute && dlg.form.active && <div className="p-2 rounded bg-amber-50 text-amber-800 text-xs">Saving the first active attribute switches <strong>{test.name}</strong> from whole-test billing to attribute billing. New orders will be billed from the attributes ticked at reception; existing orders are not changed.</div>}
            <div className="flex flex-col gap-1">
              <label htmlFor="attr-name" className="text-sm font-medium">Name *</label>
              <InputText id="attr-name" value={dlg.form.name} autoFocus maxLength={120} className={errors.name ? "p-invalid" : ""}
                onChange={(e) => setForm({ name: e.target.value, ...(dlg.mode === "add" && (!dlg.form.code || dlg.form.code === suggestCode(dlg.form.name)) ? { code: suggestCode(e.target.value) } : {}) })} />
              {errors.name && <small className="text-red-600">{errors.name}</small>}
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="flex flex-col gap-1">
                <label htmlFor="attr-code" className="text-sm font-medium">Code *</label>
                <InputText id="attr-code" value={dlg.form.code} disabled={dlg.mode === "edit"} maxLength={32} className={errors.code ? "p-invalid font-mono" : "font-mono"} onChange={(e) => setForm({ code: e.target.value.toUpperCase() })} />
                {errors.code ? <small className="text-red-600">{errors.code}</small> : dlg.mode === "edit" ? <small className="text-gray-500">A code cannot be changed.</small> : null}
              </div>
              <div className="flex flex-col gap-1">
                <label htmlFor="attr-price" className="text-sm font-medium">Price (PKR) *</label>
                <InputNumber inputId="attr-price" value={dlg.form.price} onValueChange={(e) => setForm({ price: e.value })} mode="decimal" minFractionDigits={0} maxFractionDigits={2} min={0} inputClassName={errors.price ? "p-invalid" : ""} />
                {errors.price && <small className="text-red-600">{errors.price}</small>}
              </div>
            </div>
            <div className="flex flex-col gap-1">
              <label htmlFor="attr-fields" className="text-sm font-medium">Result fields the technician enters for this attribute</label>
              <MultiSelect inputId="attr-fields" value={dlg.form.fieldCodes} options={fieldOptions} onChange={(e) => setForm({ fieldCodes: e.value })} display="chip" filter placeholder="Choose result fields" className={errors.fieldCodes ? "p-invalid" : ""} emptyMessage="This test's template has no fields" />
              {errors.fieldCodes ? <small className="text-red-600">{errors.fieldCodes}</small> : <small className="text-gray-500">Fields come from the test's result template. Two attributes may share a field.</small>}
            </div>
            <div className="flex items-center gap-2"><InputSwitch inputId="attr-active" checked={dlg.form.active} onChange={(e) => setForm({ active: e.value })} /><label htmlFor="attr-active" className="text-sm">Active (can be ordered at reception)</label></div>
          </div>
        )}
      </Dialog>

      <Dialog header="Delete attribute" visible={!!removing} onHide={() => !saving && setRemoving(null)} style={{ width: "28rem", maxWidth: "95vw" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setRemoving(null)} disabled={saving} /><Button label="Delete" icon="pi pi-trash" severity="danger" onClick={remove} loading={saving} /></div>}>
        {removing && <p className="text-sm">Delete <strong>{removing.name}</strong> ({pkr(removing.price)})? It can no longer be ordered. Orders and bills that already include it are not changed.</p>}
      </Dialog>
    </div>
  );
};
