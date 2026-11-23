import { useState, useEffect, useContext, useMemo } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";

import { DebouncedSearch } from "@/components/DebouncedSearch";
import { ExpenseForm } from "./ExpenseForm";
import { useExpense } from "../hooks/useExpense";
import { useExpenseCategory } from "@/features/expensecategories/hooks/useExpenseCategory";
import { useAuth } from "@/hooks/useAuth";
import { useSettings } from "@/hooks/useSettings";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { hasPermission } from "@/utils/permissions";
import { exportTablePdf, exportTableCsv } from "@/utils/exportDocument";

const fmtMoney = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR", maximumFractionDigits: 0 }).format(
    Number(n) || 0
  );

const fmtDate = (d) =>
  new Intl.DateTimeFormat("en-PK", {
    year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit",
  }).format(new Date(d));

const PERIODS = [
  { label: "All", value: "all" },
  { label: "Today", value: "today" },
  { label: "This month", value: "month" },
  { label: "Custom", value: "custom" },
];

// Resolve the selected period into inclusive ISO bounds (null,null = all time).
const boundsFor = (range, customDates) => {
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

const StatTile = ({ label, value, sub, icon, tone }) => (
  <div className="card p-3 h-full flex items-center gap-3">
    <span className="flex items-center justify-center h-10 w-10 rounded-lg shrink-0" style={{ background: tone.bg, color: tone.fg }}>
      <i className={`pi ${icon}`} style={{ fontSize: "1.15rem" }} />
    </span>
    <div className="min-w-0">
      <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">{label}</div>
      <div className="text-xl font-bold leading-tight truncate">{value}</div>
      {/* Reserved even when empty — a card a line shorter than its neighbours drags the row ragged. */}
      <div className="text-xs text-gray-400 truncate">{sub || " "}</div>
    </div>
  </div>
);

export const ExpenseDataTable = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { getAllExpenses, deleteExpense } = useExpense();
  const { getAllCategories } = useExpenseCategory();
  const { isAdmin, userPermissions } = useAuth();
  const { settings } = useSettings();

  const canCreate = isAdmin || hasPermission(userPermissions, "expenses", "create");
  const canEdit = isAdmin || hasPermission(userPermissions, "expenses", "edit");
  const canDeleteExp = isAdmin || hasPermission(userPermissions, "expenses", "delete");

  // table data
  const [expenses, setExpenses] = useState([]);
  const [totalAmount, setTotalAmount] = useState(0);   // money over the whole filtered window
  const [recordCount, setRecordCount] = useState(0);   // records matching, for the paginator
  const [byCategory, setByCategory] = useState([]);
  const [loading, setLoading] = useState(false);

  // table controls (server-side paging, like the Transactions ledger)
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(25);
  const [sortField, setSortField] = useState("createdAt");
  const [sortOrder, setSortOrder] = useState(-1);
  const [filter, setFilter] = useState("");
  const [category, setCategory] = useState(null);
  const [range, setRange] = useState("month");
  const [customDates, setCustomDates] = useState(null);

  const [categories, setCategories] = useState([]);
  const [dialog, setDialog] = useState({ open: false, mode: "create", data: null });
  const [viewExpense, setViewExpense] = useState(null);
  const [exporting, setExporting] = useState(false);

  const periodLabel = useMemo(() => {
    if (range === "custom" && customDates?.[0] && customDates?.[1]) {
      const f = (d) => new Intl.DateTimeFormat("en-PK", { day: "2-digit", month: "short", year: "numeric" }).format(new Date(d));
      return `${f(customDates[0])} – ${f(customDates[1])}`;
    }
    return PERIODS.find((p) => p.value === range)?.label || "All time";
  }, [range, customDates]);

  const loadExpenses = async (page = first / rows, rowsPerPage = rows, sField = sortField, sOrder = sortOrder) => {
    try {
      setLoading(true);
      const [s, e] = boundsFor(range, customDates);
      const res = await getAllExpenses(filter, s, e, {
        page, rows: rowsPerPage, sortField: sField, sortOrder: sOrder, category: category || undefined,
      });
      setExpenses(res?.expenses || []);
      setTotalAmount(res?.totalExpenses || 0);
      setRecordCount(res?.count ?? (res?.expenses || []).length);
      setByCategory(res?.byCategory || []);
    } catch (error) {
      console.error("ExpenseDataTable load error:", error);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load expenses" });
    } finally {
      setLoading(false);
    }
  };

  // Load the category list once, for the filter dropdown.
  useEffect(() => {
    (async () => {
      try {
        // Category docs store the label as `name` (the create endpoint maps categoryName -> name).
        const res = await getAllCategories(0, 200, "name", 1, "");
        const list = res?.categories || [];
        setCategories(Array.isArray(list) ? list : []);
      } catch { /* the filter simply stays empty */ }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    setFirst(0);
    loadExpenses(0, rows, sortField, sortOrder);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, category, range, customDates, rows, sortField, sortOrder]);

  // Live refresh: another desk recording an expense updates this list.
  useLiveRefresh("expenses", () => loadExpenses());

  const onPageChange = (e) => {
    setFirst(e.first);
    setRows(e.rows);
    loadExpenses(e.first / e.rows, e.rows, sortField, sortOrder);
  };
  const onSort = (e) => { setSortField(e.sortField); setSortOrder(e.sortOrder); };

  const openCreate = () => setDialog({ open: true, mode: "create", data: null });
  const openEdit = (row) => setDialog({ open: true, mode: "edit", data: row });
  const closeDialog = () => setDialog((d) => ({ ...d, open: false }));
  const onSaved = () => { closeDialog(); loadExpenses(); };

  const confirmDelete = (row) => {
    confirmDialog({
      message: (<span>Delete <b>{row.description}</b> ({fmtMoney(row.amount)})? This cannot be undone.</span>),
      header: "Delete expense",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      acceptLabel: "Delete",
      rejectLabel: "Cancel",
      accept: async () => {
        try {
          const res = await deleteExpense(row._id);
          showGlobalToast({ severity: "success", summary: "Deleted", detail: res?.message, life: 2500 });
          loadExpenses();
        } catch (error) {
          showGlobalToast({
            severity: "error", summary: "Error",
            detail: error?.response?.data?.message || "Failed to delete",
          });
        }
      },
    });
  };

  // ---- Export -------------------------------------------------------------
  // The visible page is only a slice, so an export re-reads the WHOLE filtered window first — the file
  // should contain everything the current filters describe, not just what happens to be on screen.
  const exportColumns = [
    { header: "Date", body: (r) => fmtDate(r.createdAt), width: 105 },
    { header: "Description", field: "description" },
    { header: "Category", body: (r) => r.selectedCategory || "Uncategorised", width: 110 },
    { header: "Amount (PKR)", body: (r) => Number(r.amount) || 0, align: "right", width: 85 },
  ];

  const fetchAllForExport = async () => {
    const [s, e] = boundsFor(range, customDates);
    const res = await getAllExpenses(filter, s, e, {
      sortField, sortOrder, category: category || undefined,
    });
    return res?.expenses || [];
  };

  const runExport = async (kind) => {
    setExporting(true);
    try {
      const all = await fetchAllForExport();
      const base = {
        title: "EXPENSE REGISTER",
        subtitle: periodLabel + (category ? `  ·  ${category}` : "") + (filter ? `  ·  “${filter}”` : ""),
        columns: exportColumns,
        rows: all,
        fileName: `Expense_Register_${periodLabel}`,
      };
      if (kind === "csv") {
        exportTableCsv(base);
      } else {
        exportTablePdf({
          ...base,
          hospitalName: settings?.clinicName || "",
          badge: `${all.length} record${all.length === 1 ? "" : "s"}`,
          summary: [
            { label: "Total spent", value: fmtMoney(totalAmount) },
            { label: "Records", value: `${all.length}` },
            { label: "Average", value: fmtMoney(all.length ? totalAmount / all.length : 0) },
            { label: "Top category", value: byCategory[0]?.name || "—" },
          ],
        });
      }
      showGlobalToast({
        severity: "success", summary: "Exported",
        detail: `${all.length} expense${all.length === 1 ? "" : "s"} written to ${kind.toUpperCase()}.`,
        life: 2500,
      });
    } catch (error) {
      console.error("Expense export failed:", error);
      showGlobalToast({ severity: "error", summary: "Export failed", detail: "Could not build the file." });
    } finally {
      setExporting(false);
    }
  };

  const avg = recordCount ? totalAmount / recordCount : 0;

  const actionsBody = (row) => (
    <div className="flex justify-center gap-1">
      <Button icon="pi pi-eye" rounded text severity="secondary" tooltip="View"
        tooltipOptions={{ position: "top" }} onClick={() => setViewExpense(row)} />
      {canEdit && (
        <Button icon="pi pi-pencil" rounded text severity="info" tooltip="Edit"
          tooltipOptions={{ position: "top" }} onClick={() => openEdit(row)} />
      )}
      {canDeleteExp && (
        <Button icon="pi pi-trash" rounded text severity="danger" tooltip="Delete"
          tooltipOptions={{ position: "top" }} onClick={() => confirmDelete(row)} />
      )}
    </div>
  );

  const header = (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-3 justify-between items-center">
        <span className="m-0 text-lg font-semibold">Expenses({recordCount})</span>

        <div className="flex flex-wrap items-center gap-3">
          <Dropdown
            value={category}
            options={categories.map((c) => ({ label: c.name, value: c.name })).filter((o) => o.label)}
            onChange={(e) => setCategory(e.value)}
            className="w-48"
            placeholder="All categories"
            showClear
            filter
          />
          <Dropdown
            value={range}
            options={PERIODS}
            onChange={(e) => e.value && setRange(e.value)}
            className="w-40"
            placeholder="Period"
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
          <DebouncedSearch onSearch={(v) => setFilter(v)} placeholder="Search description, category, amount…" />
        </div>
      </div>

      <div className="flex flex-wrap gap-2 items-center">
        {canCreate && <Button label="Add Expense" icon="pi pi-plus" onClick={openCreate} />}
        <Button label="Export PDF" icon="pi pi-file-pdf" severity="danger" outlined
          loading={exporting} disabled={loading} onClick={() => runExport("pdf")} />
        <Button label="Export CSV" icon="pi pi-file-excel" severity="success" outlined
          loading={exporting} disabled={loading} onClick={() => runExport("csv")} />
        {byCategory.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 ml-auto">
            <span className="text-xs text-gray-400">Top:</span>
            {byCategory.slice(0, 4).map((c) => (
              <Tag key={c.name} value={`${c.name} · ${fmtMoney(c.total)}`} severity="warning" rounded
                className="cursor-pointer"
                onClick={() => setCategory(c.name === category ? null : c.name)} />
            ))}
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="w-full space-y-4">
      <ConfirmDialog />

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-3 auto-rows-fr">
        <StatTile label={`Total · ${periodLabel}`} value={fmtMoney(totalAmount)} icon="pi-chart-line" tone={{ bg: "#fee2e2", fg: "#dc2626" }} />
        <StatTile label="Records" value={recordCount} icon="pi-list" tone={{ bg: "#e0e7ff", fg: "#4f46e5" }} />
        <StatTile label="Avg / expense" value={fmtMoney(avg)} icon="pi-calculator" tone={{ bg: "#dcfce7", fg: "#16a34a" }} />
        <StatTile
          label="Top category"
          value={byCategory[0]?.name || "—"}
          sub={byCategory[0] ? `${fmtMoney(byCategory[0].total)} over ${byCategory[0].count} entr${byCategory[0].count === 1 ? "y" : "ies"}` : ""}
          icon="pi-tags"
          tone={{ bg: "#fef3c7", fg: "#b45309" }}
        />
      </div>

      <div className="card">
        <DataTable
          header={header}
          value={expenses}
          lazy
          loading={loading}
          dataKey="_id"
          showGridlines
          paginator
          first={first}
          rows={rows}
          onPage={onPageChange}
          rowsPerPageOptions={[10, 25, 50, 100]}
          totalRecords={recordCount}
          onSort={onSort}
          sortField={sortField}
          sortOrder={sortOrder}
          emptyMessage="No expenses for this selection."
        >
          <Column body={(row, options) => first + options.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
          <Column field="description" header="Description" style={{ minWidth: "16rem" }} />
          <Column
            field="selectedCategory"
            header="Category"
            body={(row) => row.selectedCategory
              ? <Tag value={row.selectedCategory} severity="warning" rounded />
              : <span className="text-gray-400">—</span>}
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
            style={{ width: "14rem" }}
            body={(row) => <span className="text-gray-600">{fmtDate(row.createdAt)}</span>}
          />
          <Column header="Actions" body={actionsBody} style={{ width: "9rem", textAlign: "center" }} />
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
        <ExpenseForm mode={dialog.mode} initialData={dialog.data} onSuccess={onSaved} onCancel={closeDialog} />
      </Dialog>

      <Dialog
        header="Expense details"
        visible={!!viewExpense}
        onHide={() => setViewExpense(null)}
        style={{ width: "30rem" }}
        breakpoints={{ "640px": "95vw" }}
        modal
        dismissableMask
      >
        {viewExpense && (
          <div className="space-y-3">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Description</div>
              <div className="text-base font-medium">{viewExpense.description || "—"}</div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Amount</div>
                <div className="text-xl font-bold" style={{ color: "#dc2626" }}>{fmtMoney(viewExpense.amount)}</div>
              </div>
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Category</div>
                <div className="mt-1">
                  {viewExpense.selectedCategory
                    ? <Tag value={viewExpense.selectedCategory} severity="warning" rounded />
                    : <span className="text-gray-400">Uncategorised</span>}
                </div>
              </div>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Recorded</div>
                <div className="text-sm">{fmtDate(viewExpense.createdAt)}</div>
              </div>
              {viewExpense.updatedAt && (
                <div>
                  <div className="text-xs font-semibold uppercase tracking-wide text-gray-500">Last edited</div>
                  <div className="text-sm">{fmtDate(viewExpense.updatedAt)}</div>
                </div>
              )}
            </div>
          </div>
        )}
      </Dialog>
    </div>
  );
};
