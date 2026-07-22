import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { SelectButton } from "primereact/selectbutton";
import { Calendar } from "primereact/calendar";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { ExpenseForm } from "./ExpenseForm";
import { useExpense } from "../hooks/useExpense";
import { useAuth } from "@/hooks/useAuth";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { hasPermission } from "@/utils/permissions";

const fmtMoney = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(
    Number(n) || 0
  );

const fmtDate = (d) =>
  new Intl.DateTimeFormat("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(d));

const StatTile = ({ label, value, icon, tone }) => (
  <div className="card p-3 flex items-center gap-3">
    <span
      className="flex items-center justify-center h-10 w-10 rounded-lg shrink-0"
      style={{ background: tone.bg, color: tone.fg }}
    >
      <i className={`pi ${icon}`} style={{ fontSize: "1.15rem" }} />
    </span>
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-bold leading-tight truncate">{value}</div>
    </div>
  </div>
);

export const ExpenseDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { getAllExpenses, deleteExpense } = useExpense();
  const { isAdmin, userPermissions } = useAuth();

  const canCreate = isAdmin || hasPermission(userPermissions, "expenses", "create");
  const canEdit = isAdmin || hasPermission(userPermissions, "expenses", "edit");
  const canDeleteExp = isAdmin || hasPermission(userPermissions, "expenses", "delete");

  const [expenses, setExpenses] = useState([]);
  const [totalExpenses, setTotalExpenses] = useState(0);
  const [globalFilter, setGlobalFilter] = useState("");
  const [loading, setLoading] = useState(false);
  const [range, setRange] = useState("all"); // all | today | month | custom
  const [customDates, setCustomDates] = useState(null); // [start, end]

  const [dialog, setDialog] = useState({ open: false, mode: "create", data: null });

  // Resolve the active period into inclusive ISO bounds (or null for "all").
  const rangeBounds = () => {
    const now = new Date();
    if (range === "today") {
      const s = new Date(now); s.setHours(0, 0, 0, 0);
      const e = new Date(now); e.setHours(23, 59, 59, 999);
      return [s.toISOString(), e.toISOString()];
    }
    if (range === "month") {
      const s = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth() + 1, 0, 23, 59, 59, 999);
      return [s.toISOString(), e.toISOString()];
    }
    if (range === "custom" && customDates?.[0] && customDates?.[1]) {
      const s = new Date(customDates[0]); s.setHours(0, 0, 0, 0);
      const e = new Date(customDates[1]); e.setHours(23, 59, 59, 999);
      return [s.toISOString(), e.toISOString()];
    }
    return [null, null];
  };

  const loadExpenses = async (filter = "", startDate = null, endDate = null) => {
    try {
      setLoading(true);
      const response = await getAllExpenses(filter, startDate, endDate);
      setExpenses(response?.expenses || []);
      setTotalExpenses(response?.totalExpenses || 0);
    } catch (error) {
      console.log(error);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load expenses" });
    } finally {
      setLoading(false);
    }
  };

  const reload = () => { const [s, e] = rangeBounds(); loadExpenses(globalFilter, s, e); };

  useEffect(() => {
    const handler = setTimeout(reload, 400);
    return () => clearTimeout(handler);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [globalFilter, range, customDates]);

  const avg = expenses.length ? totalExpenses / expenses.length : 0;
  const periodLabel = { all: "All time", today: "Today", month: "This month", custom: "Custom range" }[range];

  const openCreate = () => setDialog({ open: true, mode: "create", data: null });
  const openEdit = (row) => setDialog({ open: true, mode: "edit", data: row });
  const closeDialog = () => setDialog((d) => ({ ...d, open: false }));

  const onSaved = () => {
    closeDialog();
    reload();
  };

  const confirmDelete = (row) => {
    confirmDialog({
      message: (
        <span>
          Delete <b>{row.description}</b> ({fmtMoney(row.amount)})? This cannot be undone.
        </span>
      ),
      header: "Delete expense",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Cancel",
      accept: async () => {
        try {
          const res = await deleteExpense(row._id);
          showGlobalToast({ severity: "success", summary: "Deleted", detail: res?.message, life: 2500 });
          reload();
        } catch (error) {
          showGlobalToast({
            severity: "error",
            summary: "Error",
            detail: error?.response?.data?.message || "Failed to delete",
          });
        }
      },
    });
  };

  const header = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div className="flex items-center gap-3">
        <span
          className="flex items-center justify-center h-10 w-10 rounded-xl shrink-0"
          style={{ background: "#dc2626", color: "#fff" }}
        >
          <i className="pi pi-wallet" style={{ fontSize: "1.2rem" }} />
        </span>
        <div>
          <div className="text-xl font-bold leading-tight">Expenses</div>
          <div className="text-sm text-gray-500">Record and manage hospital running costs.</div>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <SelectButton
          value={range}
          onChange={(e) => e.value && setRange(e.value)}
          options={[
            { label: "All", value: "all" },
            { label: "Today", value: "today" },
            { label: "Month", value: "month" },
            { label: "Custom", value: "custom" },
          ]}
          allowEmpty={false}
        />
        {range === "custom" && (
          <Calendar
            value={customDates}
            onChange={(e) => setCustomDates(e.value)}
            selectionMode="range"
            readOnlyInput
            dateFormat="dd M yy"
            placeholder="Pick a date range"
            showButtonBar
            className="w-64"
            maxDate={new Date()}
          />
        )}
        <span className="p-input-icon-left">
          <i className="pi pi-search" />
          <InputText
            value={globalFilter}
            onChange={(e) => setGlobalFilter(e.target.value)}
            placeholder="Search by category"
            className="w-56"
          />
        </span>
        {canCreate && (
          <Button label="Add Expense" icon="pi pi-plus" onClick={openCreate} />
        )}
      </div>
    </div>
  );

  const actionsBody = (row) => (
    <div className="flex justify-center gap-2">
      {canEdit && (
        <Button
          icon="pi pi-pencil"
          rounded
          text
          severity="info"
          tooltip="Edit"
          tooltipOptions={{ position: "top" }}
          onClick={() => openEdit(row)}
        />
      )}
      {canDeleteExp && (
        <Button
          icon="pi pi-trash"
          rounded
          text
          severity="danger"
          tooltip="Delete"
          tooltipOptions={{ position: "top" }}
          onClick={() => confirmDelete(row)}
        />
      )}
      {!canEdit && !canDeleteExp && <span className="text-gray-300">—</span>}
    </div>
  );

  return (
    <div className="w-full max-w-[80rem] mx-auto space-y-4">
      <ConfirmDialog />

      {/* Summary tiles */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <StatTile
          label={`Total · ${periodLabel}`}
          value={fmtMoney(totalExpenses)}
          icon="pi-chart-line"
          tone={{ bg: "#fee2e2", fg: "#dc2626" }}
        />
        <StatTile
          label="Records"
          value={expenses.length}
          icon="pi-list"
          tone={{ bg: "#e0e7ff", fg: "#4f46e5" }}
        />
        <StatTile
          label="Avg / expense"
          value={fmtMoney(avg)}
          icon="pi-calculator"
          tone={{ bg: "#dcfce7", fg: "#16a34a" }}
        />
      </div>

      <div className="card p-3">
        <DataTable
          header={header}
          value={expenses}
          loading={loading}
          dataKey="_id"
          showGridlines
          stripedRows
          paginator
          rows={12}
          sortField="createdAt"
          sortOrder={-1}
          rowsPerPageOptions={[12, 25, 50, 100]}
          emptyMessage="No expenses yet. Click “Add Expense” to record one."
          size="small"
        >
          <Column field="description" header="Description" sortable style={{ minWidth: "16rem" }} />
          <Column
            field="selectedCategory"
            header="Category"
            sortable
            body={(row) =>
              row.selectedCategory ? (
                <Tag value={row.selectedCategory} severity="warning" rounded />
              ) : (
                <span className="text-gray-400">—</span>
              )
            }
          />
          <Column
            field="amount"
            header="Amount"
            sortable
            style={{ width: "10rem" }}
            body={(row) => <span className="font-semibold">{fmtMoney(row.amount)}</span>}
          />
          <Column
            field="createdAt"
            header="Date"
            sortable
            style={{ width: "13rem" }}
            body={(row) => <span className="text-gray-600">{fmtDate(row.createdAt)}</span>}
          />
          <Column header="Actions" body={actionsBody} style={{ width: "8rem", textAlign: "center" }} />
        </DataTable>
      </div>

      <Dialog
        header={dialog.mode === "edit" ? "Edit Expense" : "Add Expense"}
        visible={dialog.open}
        onHide={closeDialog}
        style={{ width: "34rem" }}
        breakpoints={{ "640px": "95vw" }}
        modal
        dismissableMask
      >
        <ExpenseForm
          mode={dialog.mode}
          initialData={dialog.data}
          onSuccess={onSaved}
          onCancel={closeDialog}
        />
      </Dialog>
    </div>
  );
};
