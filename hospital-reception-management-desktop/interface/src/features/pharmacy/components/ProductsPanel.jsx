import { useContext, useEffect, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { confirmDialog } from "primereact/confirmdialog";
import { usePharmacy } from "../hooks/usePharmacy";
import { ProductFormDialog } from "./ProductFormDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/** Medicines & injections catalogue — pharmacist-managed, no price column (pricing lives on stock). */
export const ProductsPanel = ({ canCreate, canEdit, canDelete }) => {
  const { getProducts, getCategories, deleteProduct, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [products, setProducts] = useState([]);
  const [categories, setCategories] = useState([]);
  const [dialog, setDialog] = useState({ visible: false, editing: null });

  const refresh = async () => {
    try {
      const [p, c] = await Promise.all([getProducts(), getCategories()]);
      setProducts(p?.products || []);
      setCategories(c?.categories || []);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load medicines", life: 4000 });
    }
  };

  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = (row) => {
    confirmDialog({
      message: `Delete medicine "${row.name}"?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteProduct(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refresh();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to delete medicine", life: 4000 });
        }
      },
    });
  };

  const categoryBody = (row) => row.category?.name || "—";
  const scheduleBody = (row) => (row.scheduleFlag ? <Tag severity="warning" value="Rx" /> : null);
  const actionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" onClick={() => setDialog({ visible: true, editing: row })} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => remove(row)} />}
    </div>
  );

  return (
    <div>
      <div className="flex justify-end mb-3">
        {canCreate && <Button label="Add Medicine" icon="pi pi-plus" size="small" onClick={() => setDialog({ visible: true, editing: null })} />}
      </div>
      <DataTable value={products} loading={isLoading} paginator rows={10} emptyMessage="No medicines yet." sortField="name" sortOrder={1}>
        <Column field="name" header="Name" sortable />
        <Column header="Category" body={categoryBody} />
        <Column field="formula" header="Generic Name" />
        <Column field="company" header="Company" />
        <Column field="dosageForm" header="Form" />
        <Column field="strength" header="Strength" />
        <Column header="Rx" body={scheduleBody} style={{ width: "4rem" }} />
        {(canEdit || canDelete) && <Column header="Actions" body={actionsBody} style={{ width: "8rem" }} />}
      </DataTable>

      <ProductFormDialog
        visible={dialog.visible}
        product={dialog.editing}
        categories={categories}
        onHide={() => setDialog({ visible: false, editing: null })}
        onSuccess={refresh}
      />
    </div>
  );
};
