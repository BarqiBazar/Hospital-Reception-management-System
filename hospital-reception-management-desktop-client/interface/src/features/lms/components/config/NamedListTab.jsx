import { useCallback, useContext, useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { lmsApi, errorText } from "../../api/lmsApi";

/**
 * A simple Super Admin maintained list: sample types and rejection reasons. Code + name + description + active.
 * Starts empty; nothing is preloaded. Entries are deactivated, never deleted.
 */
export const NamedListTab = ({ path, listKey, singular, hint }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(false);
  const [editing, setEditing] = useState(null);       // null | { isNew, code, name, description }
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    try { setItems((await lmsApi.config.list(path))[listKey] || []); } catch (e) { showGlobalToast({ severity: "error", summary: "Laboratory", detail: errorText(e), life: 5000 }); } finally { setLoading(false); }
  }, [path, listKey, showGlobalToast]);
  useEffect(() => { load(); }, [load]);

  const save = async () => {
    setError("");
    try {
      const { isNew, code, name, description } = editing;
      if (isNew) await lmsApi.config.create(path, { code, name, description });
      else await lmsApi.config.update(path, code, { name, description });
      setEditing(null); await load();
    } catch (e) { setError(errorText(e)); }
  };
  const toggle = async (item) => {
    try { await lmsApi.config.setActive(path, item.code, !item.active); await load(); } catch (e) { showGlobalToast({ severity: "warn", summary: item.name, detail: errorText(e), life: 6000 }); }
  };

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-gray-500">{hint}</p>
        <Button label={`New ${singular}`} icon="pi pi-plus" onClick={() => { setError(""); setEditing({ isNew: true, code: "", name: "", description: "" }); }} />
      </div>
      <DataTable value={items} size="small" stripedRows loading={loading} emptyMessage={`No ${singular.toLowerCase()}s yet. Add the first one.`} dataKey="code">
        <Column field="code" header="Code" style={{ width: "9rem" }} body={(i) => <span className="font-mono">{i.code}</span>} />
        <Column field="name" header="Name" />
        <Column field="description" header="Description" />
        <Column header="Status" style={{ width: "8rem" }} body={(i) => <Tag value={i.active ? "Active" : "Inactive"} severity={i.active ? "success" : "secondary"} />} />
        <Column header="" style={{ width: "11rem" }} body={(i) => (
          <div className="flex gap-1">
            <Button icon="pi pi-pencil" text onClick={() => { setError(""); setEditing({ isNew: false, code: i.code, name: i.name, description: i.description || "" }); }} tooltip="Edit" />
            <Button icon={i.active ? "pi pi-ban" : "pi pi-check"} text severity={i.active ? "danger" : "success"} onClick={() => toggle(i)} tooltip={i.active ? "Deactivate" : "Reactivate"} />
          </div>
        )} />
      </DataTable>

      <Dialog header={editing?.isNew ? `New ${singular}` : `Edit ${singular}`} visible={!!editing} onHide={() => setEditing(null)} style={{ width: "30rem" }}
        footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={() => setEditing(null)} /><Button label="Save" icon="pi pi-check" onClick={save} /></div>}>
        {editing && (
          <div className="space-y-3">
            {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
            <div><label className="block text-sm font-medium mb-1">Code</label><InputText value={editing.code} disabled={!editing.isNew} onChange={(e) => setEditing({ ...editing, code: e.target.value })} className="w-full font-mono" placeholder="Letters, digits, dash" /></div>
            <div><label className="block text-sm font-medium mb-1">Name</label><InputText value={editing.name} onChange={(e) => setEditing({ ...editing, name: e.target.value })} className="w-full" /></div>
            <div><label className="block text-sm font-medium mb-1">Description (optional)</label><InputText value={editing.description} onChange={(e) => setEditing({ ...editing, description: e.target.value })} className="w-full" /></div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
