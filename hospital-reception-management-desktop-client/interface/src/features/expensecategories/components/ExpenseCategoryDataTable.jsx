import { useState, useEffect, useContext, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { InputText } from "primereact/inputtext";
import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { DebouncedSearch } from "@/components/DebouncedSearch";

import { hasPermission } from "@/utils/permissions";
import { useExpenseCategory } from "../hooks/useExpenseCategory";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(Number(n) || 0);

const StatTile = ({ label, value, icon, tone }) => (
  <div className="card p-3 flex items-center gap-3">
    <span className="flex items-center justify-center h-10 w-10 rounded-lg shrink-0" style={{ background: tone.bg, color: tone.fg }}>
      <i className={`pi ${icon}`} style={{ fontSize: "1.15rem" }} />
    </span>
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-bold leading-tight truncate">{value}</div>
    </div>
  </div>
);

/**
 * Expense Categories — single-screen CRUD (matches the Expenses screen): search + Add in the toolbar,
 * inline Edit / Delete per row, summary tiles. Gated on the `expenses` permission (categories live under it).
 */
export const ExpenseCategoryDataTable = ({ userPermissions = {}, isAdmin }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { getAllCategories, createCategory, updateCategory, deleteCategory, isLoading } = useExpenseCategory();

  const canCreate = isAdmin || hasPermission(userPermissions, "expenses", "create");
  const canEdit = isAdmin || hasPermission(userPermissions, "expenses", "edit");
  const canDelete = isAdmin || hasPermission(userPermissions, "expenses", "delete");

  const [categories, setCategories] = useState([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState("");
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [sortField, setSortField] = useState("name");
  const [sortOrder, setSortOrder] = useState(1);

  const [dialog, setDialog] = useState({ open: false, id: null, name: "" });
  const nameRef = useRef(null);

  const load = async (page = first / rows, rowsPerPage = rows, sf = sortField, so = sortOrder, f = filter) => {
    try {
      const res = await getAllCategories(page, rowsPerPage, sf, so, f);
      setCategories(res?.categories || []);
      setTotal(res?.totalCategories || 0);
    } catch {
      setCategories([]); setTotal(0);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load categories" });
    }
  };

  useEffect(() => { load(0, rows, sortField, sortOrder, filter); /* eslint-disable-next-line */ }, [rows, sortField, sortOrder, filter]);

  const onPage = (e) => { setFirst(e.first); setRows(e.rows); load(e.first / e.rows, e.rows, sortField, sortOrder, filter); };
  const onSort = (e) => { setSortField(e.sortField); setSortOrder(e.sortOrder); load(first / rows, rows, e.sortField, e.sortOrder, filter); };

  const openCreate = () => { setDialog({ open: true, id: null, name: "" }); setTimeout(() => nameRef.current?.focus(), 80); };
  const openEdit = (c) => { setDialog({ open: true, id: c._id, name: c.name }); setTimeout(() => nameRef.current?.focus(), 80); };
  const closeDialog = () => setDialog((d) => ({ ...d, open: false }));

  const save = async () => {
    const name = dialog.name.trim();
    if (!name) { showGlobalToast({ severity: "warn", summary: "Name required", detail: "Enter a category name." }); return; }
    try {
      const res = dialog.id ? await updateCategory(dialog.id, name) : await createCategory(name);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message || (dialog.id ? "Category updated" : "Category added"), life: 2500 });
      closeDialog();
      load();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Could not save.", life: 3500 });
    }
  };

  const confirmDelete = (c) => {
    confirmDialog({
      message: (c.expenseCount || 0) > 0
        ? <span><b>{c.name}</b> is used by {c.expenseCount} expense(s). Deleting it won't remove those, but they'll show no category. Continue?</span>
        : <span>Delete <b>{c.name}</b>?</span>,
      header: "Delete category",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete", rejectLabel: "Cancel",
      accept: async () => {
        try {
          const res = await deleteCategory(c._id);
          showGlobalToast({ severity: "success", summary: "Deleted", detail: res?.message, life: 2500 });
          load();
        } catch (e) {
          showGlobalToast({ severity: "warn", summary: "Warning", detail: e?.response?.data?.message || "Could not delete.", life: 3500 });
        }
      },
    });
  };

  const totalSpent = categories.reduce((s, c) => s + (Number(c.totalAmount) || 0), 0);
  const totalCount = categories.reduce((s, c) => s + (Number(c.expenseCount) || 0), 0);

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0" style={{ background: "#7c3aed", color: "#fff" }}>
          <i className="pi pi-tags" style={{ fontSize: "1.2rem" }} />
        </span>
        <div>
          <div className="text-xl font-bold leading-tight">Expense Categories</div>
          <div className="text-sm text-gray-500">Group expenses for cleaner reporting.</div>
        </div>
      </div>
      <div className="flex items-center gap-2">
        <DebouncedSearch onSearch={(v) => { setFirst(0); setFilter(v); }} placeholder="Search category name" />
        {canCreate && <Button label="Add Category" icon="pi pi-plus" onClick={openCreate} />}
      </div>
    </div>
  );

  const actionsBody = (c) => (
    <div className="flex justify-center gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text severity="info" tooltip="Edit" tooltipOptions={{ position: "top" }} onClick={() => openEdit(c)} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" tooltip="Delete" tooltipOptions={{ position: "top" }} onClick={() => confirmDelete(c)} />}
      {!canEdit && !canDelete && <span className="text-gray-300">—</span>}
    </div>
  );

  return (
    <div className="w-full max-w-[70rem] mx-auto space-y-4">
      <ConfirmDialog />

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatTile label="Categories" value={total} icon="pi-tags" tone={{ bg: "#ede9fe", fg: "#7c3aed" }} />
        <StatTile label="Total Spent (page)" value={fmtMoney(totalSpent)} icon="pi-wallet" tone={{ bg: "#fee2e2", fg: "#dc2626" }} />
        <StatTile label="Expenses (page)" value={totalCount} icon="pi-list" tone={{ bg: "#dcfce7", fg: "#16a34a" }} />
      </div>

      <div className="card p-3">
        <DataTable
          header={header}
          value={categories}
          lazy paginator
          first={first}
          rows={rows}
          totalRecords={total}
          onPage={onPage}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
          rowsPerPageOptions={[10, 25, 50]}
          loading={isLoading}
          dataKey="_id"
          showGridlines stripedRows size="small"
          emptyMessage="No categories yet. Click “Add Category”."
        >
          <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
          <Column field="name" header="Category" sortable body={(c) => <span className="font-medium">{c.name}</span>} />
          <Column field="expenseCount" header="Expenses" sortable style={{ width: "9rem" }}
            body={(c) => <Tag value={c.expenseCount || 0} severity={c.expenseCount ? "info" : "secondary"} rounded />} />
          <Column field="totalAmount" header="Total Amount" sortable style={{ width: "12rem" }}
            body={(c) => <span className="font-semibold">{fmtMoney(c.totalAmount)}</span>} />
          <Column header="Actions" body={actionsBody} style={{ width: "8rem", textAlign: "center" }} />
        </DataTable>
      </div>

      <Dialog
        header={dialog.id ? "Edit Category" : "Add Category"}
        visible={dialog.open}
        onHide={closeDialog}
        style={{ width: "26rem" }}
        breakpoints={{ "640px": "95vw" }}
        modal dismissableMask
        footer={
          <div className="flex justify-end gap-2">
            <Button label="Cancel" severity="secondary" outlined icon="pi pi-times" onClick={closeDialog} />
            <Button label={dialog.id ? "Save Changes" : "Add Category"} icon={dialog.id ? "pi pi-check" : "pi pi-plus"} loading={isLoading} onClick={save} />
          </div>
        }
      >
        <label className="block text-sm font-semibold text-gray-600 mb-1">Category name</label>
        <InputText ref={nameRef} value={dialog.name} onChange={(e) => setDialog((d) => ({ ...d, name: e.target.value }))}
          onKeyDown={(e) => e.key === "Enter" && save()} placeholder="e.g. Utilities, Medical Supplies" className="w-full" />
      </Dialog>
    </div>
  );
};
