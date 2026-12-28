import { useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorCode, errorText } from "../../api/lmApi";
import { MAX_DEPTH, descendantsOf, flattenTree } from "../../utils/categoryTree";
import { IconAction, TABLE_PROPS, withSerial } from "../LabPage";

/** Categories, subcategories and subgroups (up to 3 levels). Starts empty. */
export const CategoriesTab = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [cats, setCats] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null);
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try { setCats((await lmApi.config.list("categories")).categories || []); } catch (e) { showGlobalToast({ severity: "error", summary: "Categories", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  const rows = useMemo(() => flattenTree(cats), [cats]);
  const parentOptions = useMemo(() => {
    const blocked = editing && !editing.isNew ? new Set([editing.code, ...descendantsOf(editing.code, cats)]) : new Set();
    return [{ label: "(top level)", value: "" }, ...rows.filter((r) => r.active && r.depth < MAX_DEPTH && !blocked.has(r.code)).map((r) => ({ label: `${"— ".repeat(r.depth - 1)}${r.code} · ${r.name}`, value: r.code }))];
  }, [rows, editing, cats]);

  const save = async () => {
    setError("");
    try {
      const { isNew, code, name, description, parentCode } = editing;
      if (isNew) await lmApi.config.create("categories", { code, name, description, parentCode: parentCode || null });
      else await lmApi.config.update("categories", code, { name, description, parentCode: parentCode || null });
      setEditing(null); await load();
    } catch (e) { setError(errorText(e)); }
  };
  const toggle = async (c) => { try { await lmApi.config.setActive("categories", c.code, !c.active); await load(); } catch (e) { showGlobalToast({ severity: "warn", summary: c.name, detail: errorText(e), life: 6000 }); } };

  const remove = (c) => {
    confirmDialog({
      header: "Delete this category?",
      icon: "pi pi-trash",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Keep",
      message: `${c.name}. If it has no subcategories and no test (active or not) uses it, it is deleted for good. Otherwise it stays (deactivated), because those still need it.`,
      accept: async () => {
        try {
          if (c.active) await lmApi.config.setActive("categories", c.code, false);
          await lmApi.config.remove("categories", c.code);
          showGlobalToast({ severity: "success", summary: "Category deleted", life: 4000 });
        } catch (e) {
          if (errorCode(e) === "LMS_IN_USE") showGlobalToast({ severity: "info", summary: `${c.name} kept, deactivated`, detail: errorText(e), life: 8000 });
          else showGlobalToast({ severity: "error", summary: "Could not delete", detail: errorText(e), life: 7000 });
        } finally { await load(); }
      },
    });
  };

  return (
    <div className="space-y-3">
      <DataTable value={withSerial(rows)} header={<div className="flex flex-col gap-3"><span className="m-0 text-xl font-semibold">Categories</span>
<div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-500">Organise tests as category → subcategory → subgroup (three levels at most). Codes are unique. Deactivate first; an unused one can then be deleted for good.</p>
        <Button label="New category" icon="pi pi-plus" onClick={() => { setError(""); setEditing({ isNew: true, code: "", name: "", description: "", parentCode: "" }); }} />
      </div>
      </div>} {...TABLE_PROPS} loading={loading} emptyMessage="No categories yet. Add the first one." dataKey="code">
        <Column field="_sn" header="S. No" />
        <Column header="Name" body={(c) => <span style={{ paddingLeft: `${(c.depth - 1) * 1.25}rem` }}>{c.depth > 1 ? "└ " : ""}{c.name}</span>} />
        <Column header="Code" style={{ width: "9rem" }} body={(c) => <span className="font-mono">{c.code}</span>} />
        <Column header="Level" style={{ width: "8rem" }} body={(c) => ["", "Category", "Subcategory", "Subgroup"][c.depth]} />
        <Column header="Status" style={{ width: "8rem" }} body={(c) => <Tag value={c.active ? "Active" : "Inactive"} severity={c.active ? "success" : "secondary"} />} />
        <Column header="Actions" body={(c) => (
          <div className="flex items-center gap-2">
            <IconAction icon="pi-pencil" severity="warning" tip="Edit" onClick={() => { setError(""); setEditing({ isNew: false, code: c.code, name: c.name, description: c.description || "", parentCode: c.parentCode || "" }); }} />
            <IconAction icon={c.active ? "pi-ban" : "pi-check"} severity={c.active ? "danger" : "success"} tip={c.active ? "Deactivate" : "Reactivate"} onClick={() => toggle(c)} />
            <IconAction icon="pi-trash" severity="danger" tip="Delete" onClick={() => remove(c)} testId={`remove-cat-${c.code}`} />
          </div>
        )} />
      </DataTable>
      <ConfirmDialog />
      <Dialog header={editing?.isNew ? "New category" : "Edit category"} visible={!!editing} onHide={() => setEditing(null)} style={{ width: "32rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setEditing(null)} /><Button label="Save" icon="pi pi-check" onClick={save} /></div>}>
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
            <div><label className="block text-sm font-medium mb-1">Code</label><InputText value={editing.code} disabled={!editing.isNew} onChange={(e) => setEditing({ ...editing, code: e.target.value })} className="w-full font-mono" /></div>
            <div><label className="block text-sm font-medium mb-1">Name</label><InputText value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="w-full" /></div>
            <div><label className="block text-sm font-medium mb-1">Placed under</label><Dropdown value={editing.parentCode} options={parentOptions} onChange={(e) => setEditing({ ...editing, parentCode: e.value })} className="w-full" /></div>
            <div><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="w-full" /></div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
