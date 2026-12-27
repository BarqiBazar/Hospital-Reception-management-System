import { useContext, useEffect, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { confirmDialog } from "primereact/confirmdialog";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/** Medicine categories — pharmacist-managed, no price field at all. */
export const CategoriesPanel = ({ canCreate, canEdit, canDelete }) => {
  const { getCategories, createCategory, updateCategory, deleteCategory, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [categories, setCategories] = useState([]);
  const [dialog, setDialog] = useState({ visible: false, editing: null, name: "" });

  const refresh = async () => {
    try {
      const res = await getCategories();
      const sorted = [...(res?.categories || [])].sort((a, b) => a.name.localeCompare(b.name));
      setCategories(sorted);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load categories", life: 4000 });
    }
  };

  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openCreate = () => setDialog({ visible: true, editing: null, name: "" });
  const openEdit = (row) => setDialog({ visible: true, editing: row, name: row.name });
  const hide = () => setDialog({ visible: false, editing: null, name: "" });

  const save = async () => {
    const name = dialog.name.trim();
    if (!name) return;
    try {
      const res = dialog.editing ? await updateCategory(dialog.editing._id, { name }) : await createCategory({ name });
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      hide();
      refresh();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to save category", life: 4000 });
    }
  };

  const remove = (row) => {
    confirmDialog({
      message: `Delete category "${row.name}"?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteCategory(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refresh();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to delete category", life: 4000 });
        }
      },
    });
  };

  const actionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" onClick={() => openEdit(row)} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => remove(row)} />}
    </div>
  );

  return (
    <div>
      <div className="flex justify-end mb-3">
        {canCreate && <Button label="Add Category" icon="pi pi-plus" size="small" onClick={openCreate} />}
      </div>
      <DataTable value={categories} loading={isLoading} paginator rows={10} emptyMessage="No categories yet.">
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="name" header="Category" />
        {(canEdit || canDelete) && <Column header="Actions" body={actionsBody} style={{ width: "8rem" }} />}
      </DataTable>

      <Dialog visible={dialog.visible} header={dialog.editing ? "Edit Category" : "Add Category"} modal draggable={false}
        style={{ width: "26rem" }} onHide={hide}>
        <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4 pt-2">
          <div className="flex flex-col gap-2">
            <label htmlFor="categoryName">Category Name *</label>
            <InputText id="categoryName" value={dialog.name} autoFocus
              onChange={(e) => setDialog((d) => ({ ...d, name: e.target.value }))} />
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={hide} />
            <Button type="submit" label="Save" icon="pi pi-check" loading={isLoading} disabled={!dialog.name.trim()} size="small" />
          </div>
        </form>
      </Dialog>
    </div>
  );
};
