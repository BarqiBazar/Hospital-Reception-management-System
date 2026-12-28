import { useContext, useEffect, useRef, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { confirmDialog } from "primereact/confirmdialog";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { usePharmacy } from "../hooks/usePharmacy";
import { ProductFormDialog } from "./ProductFormDialog";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/** Medicines & injections catalogue — pharmacist-managed, no price column (pricing lives on stock).
 * Paged straight off the server (same DB-side skip/limit indexing the Patients list uses) instead of
 * fetching the whole catalogue on every load. */
export const ProductsPanel = ({ canCreate, canEdit, canDelete }) => {
  const { getProducts, getCategories, deleteProduct, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [products, setProducts] = useState([]);
  const [totalProducts, setTotalProducts] = useState(0);
  const [categories, setCategories] = useState([]);
  const [dialog, setDialog] = useState({ visible: false, editing: null });
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [filter, setFilter] = useState("");
  const loadSeqRef = useRef(0);

  const load = async (page, rowsPerPage, f) => {
    const seq = ++loadSeqRef.current;
    try {
      const p = await getProducts({ page, rows: rowsPerPage, filter: f });
      if (seq !== loadSeqRef.current) return; // a newer load superseded this one — drop it
      setProducts(p?.products || []);
      setTotalProducts(Number(p?.totalProducts) || 0);
    } catch (error) {
      if (seq !== loadSeqRef.current) return;
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load medicines", life: 4000 });
    }
  };

  useEffect(() => { getCategories().then((c) => setCategories(c?.categories || [])).catch(() => {}); }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { setFirst(0); load(0, rows, filter); }, [rows, filter]); // eslint-disable-line react-hooks/exhaustive-deps

  const refresh = () => load(first / rows, rows, filter);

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
      <div className="flex justify-between items-center mb-3 flex-wrap gap-2">
        <span className="text-sm text-gray-600">Medicines: <strong>{totalProducts}</strong></span>
        <div className="flex items-center gap-2">
          <DebouncedSearch onSearch={(v) => { setFirst(0); setFilter(v); }} placeholder="Search medicines" />
          {canCreate && <Button label="Add Medicine" icon="pi pi-plus" size="small" onClick={() => setDialog({ visible: true, editing: null })} />}
        </div>
      </div>
      <DataTable
        value={products}
        loading={isLoading}
        lazy
        paginator
        totalRecords={totalProducts}
        first={first}
        rows={rows}
        rowsPerPageOptions={[10, 25, 50]}
        onPage={(e) => { setFirst(e.first); setRows(e.rows); load(e.first / e.rows, e.rows, filter); }}
        emptyMessage="No medicines yet."
      >
        <Column body={(_, o) => first + o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="name" header="Name" />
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
