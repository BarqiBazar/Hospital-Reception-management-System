import { useContext, useEffect, useRef, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { confirmDialog } from "primereact/confirmdialog";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { usePharmacy } from "../hooks/usePharmacy";
import { StockFormDialog } from "./StockFormDialog";
import { RestockDialog } from "./RestockDialog";
import { PurchasePricingDialog } from "./PurchasePricingDialog";
import { StockHistoryDialog } from "./StockHistoryDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : "—");
const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

// A dropdown (Add/Edit Stock) needs the whole catalogue, not one page of it — requested once, apart
// from the stock table's own paged listing below.
const ALL_ROWS = 100000;

/**
 * Stock batches. `canManagePurchase` is the one deliberate exception to every other permission in
 * this module: it is never granted through the staff permission matrix (see StaffForm.jsx) — only
 * the true Super Admin can ever hold it.
 *
 * The table itself is paged straight off the server (same DB-side skip/limit indexing the Patients
 * list uses) instead of fetching every batch — and every medicine and every supplier, for the name
 * join — on every load.
 */
export const StockPanel = ({ canCreate, canEdit, canDelete, canManagePurchase, hospitalType }) => {
  const { getStock, getProducts, getDistributors, deleteStock, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [stock, setStock] = useState([]);
  const [stockCount, setStockCount] = useState(0);
  const [products, setProducts] = useState([]);
  const [distributors, setDistributors] = useState([]);
  const [stockDialog, setStockDialog] = useState({ visible: false, editing: null });
  const [restockDialog, setRestockDialog] = useState({ visible: false, row: null });
  const [purchaseDialog, setPurchaseDialog] = useState({ visible: false, row: null });
  const [historyDialog, setHistoryDialog] = useState({ visible: false, row: null });
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [filter, setFilter] = useState("");
  const loadSeqRef = useRef(0);

  const load = async (page, rowsPerPage, f) => {
    const seq = ++loadSeqRef.current;
    try {
      const s = await getStock({ page, rows: rowsPerPage, filter: f });
      if (seq !== loadSeqRef.current) return; // a newer load superseded this one — drop it
      setStock(s?.stock || []);
      setStockCount(Number(s?.stockCount) || 0);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load stock", life: 4000 });
    }
  };

  useEffect(() => {
    Promise.all([getProducts({ rows: ALL_ROWS }), getDistributors()])
      .then(([p, d]) => { setProducts(p?.products || []); setDistributors(d?.distributors || []); })
      .catch(() => {});
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFirst(0); load(0, rows, filter); }, [rows, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => load(first / rows, rows, filter);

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

  const isLow = (row) => row.status === "ACTIVE" && Number(row.totalStock) <= Number(row.stockWarning || 0);
  const productBody = (row) => row.product?.name || "—";
  const distributorBody = (row) => row.distributor?.title || "—";
  const statusBody = (row) => {
    if (row.status !== "ACTIVE") return <Tag severity="danger" value="Out of Stock" />;
    if (isLow(row)) return <Tag severity="warning" value="Low Stock" />;
    return <Tag severity="success" value="In Stock" />;
  };
  const retailBody = (row) => (hospitalType === "private" ? fmtMoney(row.retailPrice) : <span className="text-gray-400">Free</span>);
  const purchaseBody = (row) => (
    row.purchasePrice ? (
      <div>
        <div>{fmtMoney(row.purchasePrice)}</div>
        {row.purchaseDate && <div className="text-[11px] text-gray-400">{fmtDate(row.purchaseDate)}</div>}
      </div>
    ) : <span className="text-gray-400">Not set</span>
  );
  const actionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" title="Edit" onClick={() => setStockDialog({ visible: true, editing: row })} />}
      {canEdit && (row.status !== "ACTIVE" || isLow(row)) && (
        <Button icon="pi pi-plus-circle" rounded text size="small" severity={row.status !== "ACTIVE" ? "danger" : "warning"}
          title="Restock" onClick={() => setRestockDialog({ visible: true, row })} />
      )}
      {canManagePurchase && <Button icon="pi pi-dollar" rounded text size="small" severity="help"
        onClick={() => setPurchaseDialog({ visible: true, row })} />}
      <Button icon="pi pi-history" rounded text size="small" severity="secondary" title="Batch history"
        onClick={() => setHistoryDialog({ visible: true, row })} />
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => remove(row)} />}
    </div>
  );

  return (
    <div>
      <div className="flex justify-between items-center mb-3 flex-wrap gap-2">
        <span className="text-sm text-gray-600">Stock Batches: <strong>{stockCount}</strong></span>
        <div className="flex items-center gap-2">
          <DebouncedSearch onSearch={(v) => { setFirst(0); setFilter(v); }} placeholder="Search stock" />
          {canCreate && <Button label="Add Stock" icon="pi pi-plus" size="small" onClick={() => setStockDialog({ visible: true, editing: null })} />}
        </div>
      </div>
      <DataTable
        value={stock}
        loading={isLoading}
        lazy
        paginator
        totalRecords={stockCount}
        first={first}
        rows={rows}
        rowsPerPageOptions={[10, 25, 50]}
        onPage={(e) => { setFirst(e.first); setRows(e.rows); load(e.first / e.rows, e.rows, filter); }}
        emptyMessage="No stock yet."
      >
        <Column body={(_, o) => first + o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column header="Medicine" body={productBody} />
        <Column field="batchNumber" header="Batch" />
        <Column header="Expiry" body={(r) => fmtDate(r.expiryDate)} />
        <Column field="totalStock" header="Qty (packs)" />
        <Column header="Supplier" body={distributorBody} />
        <Column header="Status" body={statusBody} />
        <Column header={hospitalType === "private" ? "Sale Price" : "Price"} body={retailBody} />
        {canManagePurchase && <Column header="Purchase Price" body={purchaseBody} />}
        <Column header="Actions" body={actionsBody} style={{ width: "12rem" }} />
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
      <RestockDialog
        visible={restockDialog.visible}
        stock={restockDialog.row}
        onHide={() => setRestockDialog({ visible: false, row: null })}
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
      <StockHistoryDialog
        visible={historyDialog.visible}
        stock={historyDialog.row}
        onHide={() => setHistoryDialog({ visible: false, row: null })}
      />
    </div>
  );
};
