import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Checkbox } from "primereact/checkbox";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorCode, errorText } from "../../api/lmApi";
import { FormRenderer } from "../FormRenderer";
import { FIELD_TYPES, allFieldCodes, newField, newSection, typeLabel } from "../../utils/templateHelpers";
import { IconAction, TABLE_PROPS, withSerial } from "../LabPage";

/**
 * Result-template structures. A template is sections of fields (code, label, type, required). Units, precision,
 * options and reference ranges are NOT here: they are set per test. Editing the structure creates a new version;
 * tests keep using the version they were configured against. The five starter layouts carry no medical content.
 */
export const TemplatesTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [templates, setTemplates] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editor, setEditor] = useState(null);
  const [starterDlg, setStarterDlg] = useState(null);
  const [starters, setStarters] = useState([]);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try { setTemplates((await lmApi.config.list("templates")).templates || []); } catch (e) { showGlobalToast({ severity: "error", summary: "Templates", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  const openNew = () => { setError(""); setEditor({ isNew: true, code: "", name: "", description: "", version: null, sections: [newSection([], [])] }); };
  const openEdit = (t) => { setError(""); setEditor({ isNew: false, code: t.code, name: t.name, description: t.description || "", version: t.version, sections: JSON.parse(JSON.stringify(t.definition.sections)) }); };
  const openStarter = async () => { setError(""); try { setStarters(await lmApi.config.templateStarters()); setStarterDlg({ starter: "", code: "", name: "" }); } catch (e) { showGlobalToast({ severity: "error", summary: "Starters", detail: errorText(e), life: 5000 }); } };

  const save = async () => {
    setError("");
    try {
      const definition = { sections: editor.sections };
      if (editor.isNew) await lmApi.config.create("templates", { code: editor.code, name: editor.name, description: editor.description, definition });
      else await lmApi.config.update("templates", editor.code, { name: editor.name, description: editor.description, definition, expectedVersion: editor.version });
      setEditor(null); await load();
    } catch (e) { setError(errorText(e)); }
  };
  const saveStarter = async () => {
    setError("");
    try { await lmApi.config.templateFromStarter(starterDlg); setStarterDlg(null); await load(); } catch (e) { setError(errorText(e)); }
  };
  const toggle = async (t) => { try { await lmApi.config.setActive("templates", t.code, !t.active); await load(); } catch (e) { showGlobalToast({ severity: "warn", summary: t.name, detail: errorText(e), life: 6000 }); } };

  const remove = (t) => {
    confirmDialog({
      header: "Delete this template?",
      icon: "pi pi-trash",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Keep",
      message: `${t.name} (all ${t.version} version${t.version === 1 ? "" : "s"}). If no test (active or not) uses it, it is deleted for good. Otherwise it stays (deactivated), because those tests still need it.`,
      accept: async () => {
        try {
          if (t.active) await lmApi.config.setActive("templates", t.code, false);
          await lmApi.config.deleteTemplate(t.code);
          showGlobalToast({ severity: "success", summary: "Template deleted", life: 4000 });
        } catch (e) {
          if (errorCode(e) === "LMS_IN_USE") showGlobalToast({ severity: "info", summary: `${t.name} kept, deactivated`, detail: errorText(e), life: 8000 });
          else showGlobalToast({ severity: "error", summary: "Could not delete", detail: errorText(e), life: 7000 });
        } finally { await load(); }
      },
    });
  };

  // ---- editing operations on the structure ----
  const patchSection = (si, patch) => setEditor((e) => ({ ...e, sections: e.sections.map((s, i) => (i === si ? { ...s, ...patch } : s)) }));
  const patchField = (si, fi, patch) => setEditor((e) => ({ ...e, sections: e.sections.map((s, i) => (i === si ? { ...s, fields: s.fields.map((f, j) => (j === fi ? { ...f, ...patch } : f)) } : s)) }));
  const addField = (si) => setEditor((e) => ({ ...e, sections: e.sections.map((s, i) => (i === si ? { ...s, fields: [...s.fields, newField(allFieldCodes({ sections: e.sections }))] } : s)) }));
  const removeField = (si, fi) => setEditor((e) => ({ ...e, sections: e.sections.map((s, i) => (i === si ? { ...s, fields: s.fields.filter((_, j) => j !== fi) } : s)) }));
  const moveField = (si, fi, d) => setEditor((e) => ({ ...e, sections: e.sections.map((s, i) => { if (i !== si) return s; const f = [...s.fields]; const j = fi + d; if (j < 0 || j >= f.length) return s; [f[fi], f[j]] = [f[j], f[fi]]; return { ...s, fields: f }; }) }));
  const addSection = () => setEditor((e) => ({ ...e, sections: [...e.sections, newSection(e.sections.map((s) => s.code), allFieldCodes({ sections: e.sections }))] }));
  const removeSection = (si) => setEditor((e) => ({ ...e, sections: e.sections.filter((_, i) => i !== si) }));
  const moveSection = (si, d) => setEditor((e) => { const s = [...e.sections]; const j = si + d; if (j < 0 || j >= s.length) return e; [s[si], s[j]] = [s[j], s[si]]; return { ...e, sections: s }; });

  return (
    <div className="space-y-3">
      <DataTable value={withSerial(templates)} header={<div className="flex flex-col gap-3"><span className="m-0 text-xl font-semibold">Templates</span>
<div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-gray-500">A template is the structure of a result form. Units, decimals, options and reference ranges are set per test. Editing a template creates a new version; existing tests keep the version they use.</p>
        <div className="flex gap-2">
          <Button label="From starter layout" icon="pi pi-clone" outlined onClick={openStarter} />
          <Button label="New template" icon="pi pi-plus" onClick={openNew} />
        </div>
      </div>
      </div>} {...TABLE_PROPS} loading={loading} emptyMessage="No templates yet. Create one, or copy a generic starter layout." dataKey="code">
        <Column field="_sn" header="S. No" />
        <Column header="Code" style={{ width: "9rem" }} body={(t) => <span className="font-mono">{t.code}</span>} />
        <Column field="name" header="Name" />
        <Column header="Sections / fields" style={{ width: "10rem" }} body={(t) => `${t.definition.sections.length} / ${t.definition.sections.reduce((n, s) => n + s.fields.length, 0)}`} />
        <Column header="Version" style={{ width: "6rem" }} body={(t) => `v${t.version}`} />
        <Column header="Status" style={{ width: "8rem" }} body={(t) => <Tag value={t.active ? "Active" : "Inactive"} severity={t.active ? "success" : "secondary"} />} />
        <Column header="Actions" body={(t) => (
          <div className="flex items-center gap-2">
            <IconAction icon="pi-pencil" severity="warning" tip="Edit structure" onClick={() => openEdit(t)} />
            <IconAction icon={t.active ? "pi-ban" : "pi-check"} severity={t.active ? "danger" : "success"} tip={t.active ? "Deactivate" : "Reactivate"} onClick={() => toggle(t)} />
            <IconAction icon="pi-trash" severity="danger" tip="Delete" onClick={() => remove(t)} testId={`remove-tpl-${t.code}`} />
          </div>
        )} />
      </DataTable>
      <ConfirmDialog />

      <Dialog header="New template from a starter layout" visible={!!starterDlg} onHide={() => setStarterDlg(null)} style={{ width: "32rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setStarterDlg(null)} /><Button label="Create" icon="pi pi-check" onClick={saveStarter} disabled={!starterDlg?.starter} /></div>}>
        {starterDlg && (
          <div className="space-y-3">
            {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
            <p className="text-sm text-gray-500">Starter layouts are generic structures with no units, ranges or test names. They become ordinary templates you can edit.</p>
            <Dropdown value={starterDlg.starter} options={starters.map((s) => ({ label: `${s.name} - ${s.description}`, value: s.key }))} onChange={(e) => { const s = starters.find((x) => x.key === e.value); setStarterDlg({ ...starterDlg, starter: e.value, name: starterDlg.name || s?.name || "" }); }} placeholder="Choose a layout" className="w-full" />
            <div><label className="block text-sm font-medium mb-1">Code</label><InputText value={starterDlg.code} onChange={(e) => setStarterDlg({ ...starterDlg, code: e.target.value })} className="w-full font-mono" /></div>
            <div><label className="block text-sm font-medium mb-1">Name</label><InputText value={starterDlg.name} onChange={(e) => setStarterDlg({ ...starterDlg, name: e.target.value })} className="w-full" /></div>
          </div>
        )}
      </Dialog>

      <Dialog header={editor?.isNew ? "New template" : `Edit template ${editor?.code} (version ${editor?.version})`} visible={!!editor} onHide={() => setEditor(null)} style={{ width: "92vw", maxWidth: "1200px" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setEditor(null)} /><Button label={editor?.isNew ? "Create" : "Save (new version if the structure changed)"} icon="pi pi-check" onClick={save} /></div>}>
        {editor && (
          <div className="grid grid-cols-1 xl:grid-cols-5 gap-4">
            <div className="xl:col-span-3 space-y-3">
              {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div><label className="block text-sm font-medium mb-1">Code</label><InputText value={editor.code} disabled={!editor.isNew} onChange={(e) => setEditor({ ...editor, code: e.target.value })} className="w-full font-mono" /></div>
                <div className="md:col-span-2"><label className="block text-sm font-medium mb-1">Name</label><InputText value={editor.name} onChange={(e) => setEditor({ ...editor, name: e.target.value })} className="w-full" /></div>
              </div>
              <div><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={editor.description} onChange={(e) => setEditor({ ...editor, description: e.target.value })} className="w-full" /></div>
              {editor.sections.map((s, si) => (
                <section key={si} className="border rounded p-3 space-y-2">
                  <div className="flex flex-wrap items-end gap-2">
                    <div><label className="block text-xs text-gray-500">Section code</label><InputText value={s.code} onChange={(e) => patchSection(si, { code: e.target.value })} className="w-32 font-mono" /></div>
                    <div className="flex-1 min-w-[10rem]"><label className="block text-xs text-gray-500">Section title</label><InputText value={s.title} onChange={(e) => patchSection(si, { title: e.target.value })} className="w-full" /></div>
                    <Button icon="pi pi-arrow-up" text onClick={() => moveSection(si, -1)} disabled={si === 0} /><Button icon="pi pi-arrow-down" text onClick={() => moveSection(si, 1)} disabled={si === editor.sections.length - 1} />
                    <Button icon="pi pi-trash" text severity="danger" onClick={() => removeSection(si)} disabled={editor.sections.length === 1} tooltip="Remove section" />
                  </div>
                  <table className="w-full text-sm">
                    <thead><tr className="text-left text-xs text-gray-500"><th className="w-28">Field code</th><th>Label</th><th className="w-52">Type</th><th className="w-20 text-center">Required</th><th className="w-32" /></tr></thead>
                    <tbody>
                      {s.fields.map((f, fi) => (
                        <tr key={fi}>
                          <td className="pr-1 py-1"><InputText value={f.code} onChange={(e) => patchField(si, fi, { code: e.target.value })} className="w-full font-mono" /></td>
                          <td className="pr-1"><InputText value={f.label} onChange={(e) => patchField(si, fi, { label: e.target.value })} className="w-full" /></td>
                          <td className="pr-1"><Dropdown value={f.type} options={FIELD_TYPES} onChange={(e) => patchField(si, fi, { type: e.value })} className="w-full" /></td>
                          <td className="text-center"><Checkbox checked={!!f.required} onChange={(e) => patchField(si, fi, { required: e.checked })} /></td>
                          <td className="text-right whitespace-nowrap">
                            <Button icon="pi pi-arrow-up" text size="small" onClick={() => moveField(si, fi, -1)} disabled={fi === 0} /><Button icon="pi pi-arrow-down" text size="small" onClick={() => moveField(si, fi, 1)} disabled={fi === s.fields.length - 1} />
                            <Button icon="pi pi-trash" text severity="danger" size="small" onClick={() => removeField(si, fi)} disabled={s.fields.length === 1} />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <Button label="Add field" icon="pi pi-plus" text size="small" onClick={() => addField(si)} />
                </section>
              ))}
              <Button label="Add section" icon="pi pi-plus" outlined onClick={addSection} />
              <p className="text-xs text-gray-500">Field types: {FIELD_TYPES.map((t) => t.label).join(", ")}. Unit, decimals, options and reference ranges are entered on each test.</p>
            </div>
            <div className="xl:col-span-2">
              <h4 className="font-semibold mb-2">Live preview</h4>
              <p className="text-xs text-gray-500 mb-2">This is how the technician's form will be laid out. Types shown: {editor.sections.flatMap((s) => s.fields).map((f) => typeLabel(f.type)).filter((v, i, a) => a.indexOf(v) === i).join(", ") || "-"}.</p>
              <FormRenderer definition={{ sections: editor.sections }} />
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
