import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { confirmDialog, ConfirmDialog } from "primereact/confirmdialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmApi, errorCode, errorText } from "../../api/lmApi";
import { IconAction, TABLE_PROPS, withSerial } from "../LabPage";

/**
 * A simple Super Admin maintained list: sample types, rejection reasons, technicians, pathologists. Code + name +
 * description + active. Starts empty; nothing is preloaded. Deactivating always works; permanent deletion
 * (`allowDelete`) is offered only for the lists the server allows it for — refused while the entry is still in use
 * (same rule as deleting a laboratory test): it then stays, deactivated, because existing records still need it.
 */
export const NamedListTab = ({ path, listKey, singular, hint, extended = false, allowDelete = false }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null);       // null | { isNew, code, name, description }
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await lmApi.config.list(path))[listKey] || []); } catch (e) { showGlobalToast({ severity: "error", summary: "Laboratory", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [path, listKey, showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setError("");
    try {
      const { isNew, code, name, description, container, collectionInstructions } = editing;
      const extra = extended ? { container, collectionInstructions } : {};
      if (isNew) await lmApi.config.create(path, { code, name, description, ...extra });
      else await lmApi.config.update(path, code, { name, description, ...extra });
      setEditing(null); await load();
    } catch (e) { setError(errorText(e)); }
  };
  const toggle = async (item) => {
    try { await lmApi.config.setActive(path, item.code, !item.active); await load(); } catch (e) { showGlobalToast({ severity: "warn", summary: item.name, detail: errorText(e), life: 6000 }); }
  };

  const remove = (item) => {
    confirmDialog({
      header: `Delete this ${singular.toLowerCase()}?`,
      icon: "pi pi-trash",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Keep",
      message: `${item.name}. If it was never used, it is deleted for good. If it was used, it stays (deactivated), because existing records still need it.`,
      accept: async () => {
        try {
          if (item.active) await lmApi.config.setActive(path, item.code, false);
          await lmApi.config.remove(path, item.code);
          showGlobalToast({ severity: "success", summary: `${singular} deleted`, life: 4000 });
        } catch (e) {
          if (errorCode(e) === "LMS_IN_USE") showGlobalToast({ severity: "info", summary: `${item.name} kept, deactivated`, detail: errorText(e), life: 8000 });
          else showGlobalToast({ severity: "error", summary: "Could not delete", detail: errorText(e), life: 7000 });
        } finally { await load(); }
      },
    });
  };

  return (
    <div className="space-y-3">
      <DataTable value={withSerial(items)} header={<div className="flex flex-col gap-3"><span className="m-0 text-xl font-semibold">{singular}s</span>
<div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-500">{hint}</p>
        <Button label={`New ${singular}`} icon="pi pi-plus" onClick={() => { setError(""); setEditing({ isNew: true, code: "", name: "", description: "", container: "", collectionInstructions: "" }); }} />
      </div>
      </div>} {...TABLE_PROPS} loading={loading} emptyMessage={`No ${singular.toLowerCase()}s yet. Add the first one.`} dataKey="code">
        <Column field="_sn" header="S. No" />
        <Column field="code" header="Code" style={{ width: "9rem" }} body={(i) => <span className="font-mono">{i.code}</span>} />
        <Column field="name" header="Name" />
        <Column field="description" header="Description" />
        {extended && <Column field="container" header="Container" />}
        {extended && <Column field="collectionInstructions" header="Collection instructions" />}
        <Column header="Status" style={{ width: "8rem" }} body={(i) => <Tag value={i.active ? "Active" : "Inactive"} severity={i.active ? "success" : "secondary"} />} />
        <Column header="Actions" body={(i) => (
          <div className="flex items-center gap-2">
            <IconAction icon="pi-pencil" severity="warning" onClick={() => { setError(""); setEditing({ isNew: false, code: i.code, name: i.name, description: i.description || "", container: i.container || "", collectionInstructions: i.collectionInstructions || "" }); }} tip="Edit" />
            <IconAction icon={i.active ? "pi-ban" : "pi-check"} severity={i.active ? "danger" : "success"} onClick={() => toggle(i)} tip={i.active ? "Deactivate" : "Reactivate"} />
            {allowDelete && <IconAction icon="pi-trash" severity="danger" onClick={() => remove(i)} tip="Delete" testId={`remove-${i.code}`} />}
          </div>
        )} />
      </DataTable>
      {allowDelete && <ConfirmDialog />}

      <Dialog header={editing?.isNew ? `New ${singular}` : `Edit ${singular}`} visible={!!editing} onHide={() => setEditing(null)} style={{ width: "30rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setEditing(null)} /><Button label="Save" icon="pi pi-check" onClick={save} /></div>}>
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
            <div><label className="block text-sm font-medium mb-1">Code</label><InputText value={editing.code} disabled={!editing.isNew} onChange={(e) => setEditing({ ...editing, code: e.target.value })} className="w-full font-mono" placeholder="Letters, digits, dash" /></div>
            <div><label className="block text-sm font-medium mb-1">Name</label><InputText value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="w-full" /></div>
            <div><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="w-full" /></div>
            {extended && <div><label className="block text-sm font-medium mb-1">Container (optional)</label><InputText value={editing.container} onChange={(e) => setEditing({ ...editing, container: e.target.value })} className="w-full" maxLength={200} /></div>}
            {extended && <div><label className="block text-sm font-medium mb-1">Collection instructions (optional)</label><InputText value={editing.collectionInstructions} onChange={(e) => setEditing({ ...editing, collectionInstructions: e.target.value })} className="w-full" maxLength={600} /></div>}
          </div>
        )}
      </Dialog>
    </div>
  );
};
