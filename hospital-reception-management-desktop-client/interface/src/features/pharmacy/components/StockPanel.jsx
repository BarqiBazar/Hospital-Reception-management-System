import { useContext, useEffect, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { confirmDialog } from "primereact/confirmdialog";
import { usePharmacy } from "../hooks/usePharmacy";
import { StockFormDialog } from "./StockFormDialog";
import { PurchasePricingDialog } from "./PurchasePricingDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : "—");
const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

/**
 * Stock batches. `canManagePurchase` is the one deliberate exception to every other permission in
 * this module: it is never granted through the staff permission matrix (see StaffForm.jsx) — only
 * the true Super Admin can ever hold it.
 */
export const StockPanel = ({ canCreate, canEdit, canDelete, canManagePurchase, hospitalType }) => {
  const { getStock, getProducts, getDistributors, deleteStock, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [stock, setStock] = useState([]);
  const [products, setProducts] = useState([]);
  const [distributors, setDistributors] = useState([]);
  const [stockDialog, setStockDialog] = useState({ visible: false, editing: null });
  const [purchaseDialog, setPurchaseDialog] = useState({ visible: false, row: null });

  const refresh = async () => {
    try {
      const [s, p, d] = await Promise.all([getStock(), getProducts(), getDistributors()]);
      setStock(s?.stock || []);
      setProducts(p?.products || []);
      setDistributors(d?.distributors || []);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load stock", life: 4000 });
    }
  };

  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const remove = (row) => {
    confirmDialog({
      message: `Delete this batch of "${row.product?.name || "medicine"}" (batch ${row.batchNumber})?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteStock(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refresh();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to delete stock", life: 4000 });
        }
      },
    });
  };

  const productBody = (row) => row.product?.name || "—";
  const distributorBody = (row) => row.distributor?.title || "—";
  const statusBody = (row) => (
    <Tag severity={row.status === "ACTIVE" ? "success" : "danger"} value={row.status === "ACTIVE" ? "In Stock" : "Out of Stock"} />
  );
  const retailBody = (row) => (hospitalType === "private" ? fmtMoney(row.retailPrice) : <span className="text-gray-400">Free</span>);
  const purchaseBody = (row) => (
    row.purchasePrice ? fmtMoney(row.purchasePrice) : <span className="text-gray-400">Not set</span>
  );
  const actionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" onClick={() => setStockDialog({ visible: true, editing: row })} />}
      {canManagePurchase && <Button icon="pi pi-dollar" rounded text size="small" severity="help"
        onClick={() => setPurchaseDialog({ visible: true, row })} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => remove(row)} />}
    </div>
  );

  return (
    <div>
      <div className="flex justify-end mb-3">
        {canCreate && <Button label="Add Stock" icon="pi pi-plus" size="small" onClick={() => setStockDialog({ visible: true, editing: null })} />}
      </div>
      <DataTable value={stock} loading={isLoading} paginator rows={10} emptyMessage="No stock yet.">
        <Column header="Medicine" body={productBody} />
        <Column field="batchNumber" header="Batch" />
        <Column header="Expiry" body={(r) => fmtDate(r.expiryDate)} />
        <Column field="totalStock" header="Qty (packs)" />
        <Column header="Supplier" body={distributorBody} />
        <Column header="Status" body={statusBody} />
        <Column header={hospitalType === "private" ? "Sale Price" : "Price"} body={retailBody} />
        {canManagePurchase && <Column header="Purchase Price" body={purchaseBody} />}
        {(canEdit || canDelete || canManagePurchase) && <Column header="Actions" body={actionsBody} style={{ width: "10rem" }} />}
      </DataTable>

      <StockFormDialog
        visible={stockDialog.visible}
        stock={stockDialog.editing}
        products={products}
        distributors={distributors}
        hospitalType={hospitalType}
        onHide={() => setStockDialog({ visible: false, editing: null })}
        onSuccess={refresh}
      />
      {canManagePurchase && (
        <PurchasePricingDialog
          visible={purchaseDialog.visible}
          stock={purchaseDialog.row}
          onHide={() => setPurchaseDialog({ visible: false, row: null })}
          onSuccess={refresh}
        />
      )}
    </div>
  );
};
