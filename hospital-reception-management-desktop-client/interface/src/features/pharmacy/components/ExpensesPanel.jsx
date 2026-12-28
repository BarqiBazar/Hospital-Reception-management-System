import { useContext, useEffect, useState } from "react";
import { TabView, TabPanel } from "primereact/tabview";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Tag } from "primereact/tag";
import { confirmDialog } from "primereact/confirmdialog";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;
const EMPTY_EXPENSE = { description: "", amount: null, category_id: "" };

/** The pharmacy's own running costs (rent, utilities, salaries...) — separate from HMS's own Expenses module. */
export const ExpensesPanel = ({ canCreate, canEdit, canDelete }) => {
  const {
    getExpenses, createExpense, deleteExpense,
    getExpenseCategories, createExpenseCategory, updateExpenseCategory, deleteExpenseCategory,
    isLoading,
  } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [expenses, setExpenses] = useState([]);
  const [totalAmount, setTotalAmount] = useState(0);
  const [categories, setCategories] = useState([]);
  const [expenseDialog, setExpenseDialog] = useState({ visible: false, form: EMPTY_EXPENSE });
  const [categoryDialog, setCategoryDialog] = useState({ visible: false, editing: null, name: "" });

  const err = (error, fallback) => error?.response?.data?.message || fallback;

  const refreshExpenses = async () => {
    try {
      const res = await getExpenses();
      setExpenses(res?.expenses || []);
      setTotalAmount(res?.totalAmount || 0);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to load expenses"), life: 4000 });
    }
  };

  const refreshCategories = async () => {
    try {
      const res = await getExpenseCategories();
      setCategories(res?.categories || []);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to load expense categories"), life: 4000 });
    }
  };

  useEffect(() => { refreshExpenses(); refreshCategories(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Expenses ----
  const openCreateExpense = () => setExpenseDialog({ visible: true, form: EMPTY_EXPENSE });
  const hideExpense = () => setExpenseDialog({ visible: false, form: EMPTY_EXPENSE });

  const saveExpense = async () => {
    const { description, amount, category_id } = expenseDialog.form;
    if (!description.trim() || !amount) return;
    try {
      const res = await createExpense({ description: description.trim(), amount, category_id });
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      hideExpense();
      refreshExpenses();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to save expense"), life: 4000 });
    }
  };

  const removeExpense = (row) => {
    confirmDialog({
      message: `Delete the expense "${row.description}" (${fmtMoney(row.amount)})?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteExpense(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refreshExpenses();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to delete expense"), life: 4000 });
        }
      },
    });
  };

  const expenseActionsBody = (row) => (
    canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => removeExpense(row)} />
  );

  // ---- Categories ----
  const openCreateCategory = () => setCategoryDialog({ visible: true, editing: null, name: "" });
  const openEditCategory = (row) => setCategoryDialog({ visible: true, editing: row, name: row.name });
  const hideCategory = () => setCategoryDialog({ visible: false, editing: null, name: "" });

  const saveCategory = async () => {
    const name = categoryDialog.name.trim();
    if (!name) return;
    try {
      const res = categoryDialog.editing
        ? await updateExpenseCategory(categoryDialog.editing._id, { name })
        : await createExpenseCategory({ name });
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      hideCategory();
      refreshCategories();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to save category"), life: 4000 });
    }
  };

  const removeCategory = (row) => {
    confirmDialog({
      message: `Delete expense category "${row.name}"?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteExpenseCategory(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refreshCategories();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: err(error, "Failed to delete category"), life: 4000 });
        }
      },
    });
  };

  const categoryActionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" onClick={() => openEditCategory(row)} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => removeCategory(row)} />}
    </div>
  );

  return (
    <div>
      <TabView>
        <TabPanel header="Expenses" leftIcon="pi pi-wallet mr-2">
          <div className="flex items-center justify-between mb-3">
            <Tag severity="warning" value={`Total: ${fmtMoney(totalAmount)}`} className="text-sm" />
            {canCreate && <Button label="Add Expense" icon="pi pi-plus" size="small" onClick={openCreateExpense} />}
          </div>
          <DataTable value={expenses} loading={isLoading} paginator rows={10} stripedRows emptyMessage="No expenses logged yet.">
            <Column header="Date" body={(e) => (e.createdAt || "").slice(0, 10)} style={{ width: "8rem" }} />
            <Column field="description" header="Description" />
            <Column header="Category" body={(e) => e.categoryName || <span className="text-gray-300">—</span>} style={{ width: "10rem" }} />
            <Column header="Amount" body={(e) => <span className="tabular-nums font-semibold">{fmtMoney(e.amount)}</span>} style={{ width: "8rem" }} />
            {canDelete && <Column header="Actions" body={expenseActionsBody} style={{ width: "6rem" }} />}
          </DataTable>
        </TabPanel>
        <TabPanel header="Categories" leftIcon="pi pi-tags mr-2">
          <div className="flex justify-end mb-3">
            {canCreate && <Button label="Add Category" icon="pi pi-plus" size="small" onClick={openCreateCategory} />}
          </div>
          <DataTable value={categories} loading={isLoading} paginator rows={10} emptyMessage="No expense categories yet.">
            <Column field="name" header="Category" />
            {(canEdit || canDelete) && <Column header="Actions" body={categoryActionsBody} style={{ width: "8rem" }} />}
          </DataTable>
        </TabPanel>
      </TabView>

      <Dialog visible={expenseDialog.visible} header="Add Expense" modal draggable={false} style={{ width: "28rem" }} onHide={hideExpense}>
        <form onSubmit={(e) => { e.preventDefault(); saveExpense(); }} className="space-y-4 pt-2">
          <div className="flex flex-col gap-2">
            <label htmlFor="expenseDescription">Description *</label>
            <InputText id="expenseDescription" autoFocus value={expenseDialog.form.description}
              onChange={(e) => setExpenseDialog((d) => ({ ...d, form: { ...d.form, description: e.target.value } }))} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="expenseAmount">Amount *</label>
            <InputNumber id="expenseAmount" value={expenseDialog.form.amount} mode="currency" currency="PKR" locale="en-US"
              onValueChange={(e) => setExpenseDialog((d) => ({ ...d, form: { ...d.form, amount: e.value } }))} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="expenseCategory">Category</label>
            <Dropdown id="expenseCategory" value={expenseDialog.form.category_id} showClear
              options={categories.map((c) => ({ label: c.name, value: c._id }))} placeholder="No category"
              onChange={(e) => setExpenseDialog((d) => ({ ...d, form: { ...d.form, category_id: e.value } }))} />
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={hideExpense} />
            <Button type="submit" label="Save" icon="pi pi-check" loading={isLoading}
              disabled={!expenseDialog.form.description.trim() || !expenseDialog.form.amount} size="small" />
          </div>
        </form>
      </Dialog>

      <Dialog visible={categoryDialog.visible} header={categoryDialog.editing ? "Edit Category" : "Add Category"} modal draggable={false}
        style={{ width: "26rem" }} onHide={hideCategory}>
        <form onSubmit={(e) => { e.preventDefault(); saveCategory(); }} className="space-y-4 pt-2">
          <div className="flex flex-col gap-2">
            <label htmlFor="expenseCategoryName">Category Name *</label>
            <InputText id="expenseCategoryName" value={categoryDialog.name} autoFocus
              onChange={(e) => setCategoryDialog((d) => ({ ...d, name: e.target.value }))} />
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={hideCategory} />
            <Button type="submit" label="Save" icon="pi pi-check" loading={isLoading} disabled={!categoryDialog.name.trim()} size="small" />
          </div>
        </form>
      </Dialog>
    </div>
  );
};
