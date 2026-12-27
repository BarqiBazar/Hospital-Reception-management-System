import { useContext, useEffect, useState } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { confirmDialog } from "primereact/confirmdialog";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { DistributorLedgerDialog } from "./DistributorLedgerDialog";

const EMPTY = { title: "", phone: "", address: "", booker: "", accountNumber: "", ntn: "" };
const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

/** Suppliers (distributors) — contact info only, pharmacist-managed. The financial ledger
 * (`canManagePurchase`) is Super-Admin-only, never shown or editable by anyone else. */
export const DistributorsPanel = ({ canCreate, canEdit, canDelete, canManagePurchase }) => {
  const { getDistributors, createDistributor, updateDistributor, deleteDistributor, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [distributors, setDistributors] = useState([]);
  const [dialog, setDialog] = useState({ visible: false, editing: null, form: EMPTY });
  const [ledgerDialog, setLedgerDialog] = useState({ visible: false, row: null });

  const refresh = async () => {
    try {
      const res = await getDistributors();
      const sorted = [...(res?.distributors || [])].sort((a, b) => a.title.localeCompare(b.title));
      setDistributors(sorted);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load suppliers", life: 4000 });
    }
  };

  useEffect(() => { refresh(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const openCreate = () => setDialog({ visible: true, editing: null, form: EMPTY });
  const openEdit = (row) => setDialog({
    visible: true, editing: row,
    form: {
      title: row.title, phone: row.phone || "", address: row.address || "",
      booker: row.booker || "", accountNumber: row.accountNumber || "", ntn: row.ntn || "",
    },
  });
  const hide = () => setDialog({ visible: false, editing: null, form: EMPTY });

  const save = async () => {
    const title = dialog.form.title.trim();
    if (!title) return;
    const payload = {
      title, phone: dialog.form.phone.trim(), address: dialog.form.address.trim(),
      booker: dialog.form.booker.trim(), accountNumber: dialog.form.accountNumber.trim(), ntn: dialog.form.ntn.trim(),
    };
    try {
      const res = dialog.editing ? await updateDistributor(dialog.editing._id, payload) : await createDistributor(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      hide();
      refresh();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to save supplier", life: 4000 });
    }
  };

  const remove = (row) => {
    confirmDialog({
      message: `Delete supplier "${row.title}"?`,
      header: "Confirm Delete",
      icon: "pi pi-exclamation-triangle",
      acceptClassName: "p-button-danger",
      accept: async () => {
        try {
          const res = await deleteDistributor(row._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
          refresh();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to delete supplier", life: 4000 });
        }
      },
    });
  };

  const actionsBody = (row) => (
    <div className="flex gap-2">
      {canEdit && <Button icon="pi pi-pencil" rounded text size="small" onClick={() => openEdit(row)} />}
      {canManagePurchase && <Button icon="pi pi-wallet" rounded text size="small" severity="help" title="Financial ledger"
        onClick={() => setLedgerDialog({ visible: true, row })} />}
      {canDelete && <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => remove(row)} />}
    </div>
  );

  return (
    <div>
      <div className="flex justify-end mb-3">
        {canCreate && <Button label="Add Supplier" icon="pi pi-plus" size="small" onClick={openCreate} />}
      </div>
      <DataTable value={distributors} loading={isLoading} paginator rows={10} emptyMessage="No suppliers yet.">
        <Column body={(_, o) => o.rowIndex + 1} header="S. No" style={{ width: "5rem" }} />
        <Column field="title" header="Supplier" />
        <Column field="phone" header="Phone" />
        {canManagePurchase && <Column header="Owed" body={(r) => fmtMoney(r.outstandingBalance)} />}
        {(canEdit || canDelete || canManagePurchase) && <Column header="Actions" body={actionsBody} style={{ width: "10rem" }} />}
      </DataTable>

      <Dialog visible={dialog.visible} header={dialog.editing ? "Edit Supplier" : "Add Supplier"} modal draggable={false}
        style={{ width: "48rem", minHeight: "32rem" }} breakpoints={{ "960px": "90vw" }} onHide={hide}>
        <form onSubmit={(e) => { e.preventDefault(); save(); }} className="space-y-4 pt-2">
          <div className="flex gap-4">
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierTitle">Supplier Name *</label>
              <InputText id="supplierTitle" value={dialog.form.title} autoFocus
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, title: e.target.value } }))} />
            </div>
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierAddress">Address</label>
              <InputText id="supplierAddress" value={dialog.form.address}
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, address: e.target.value } }))} />
            </div>
          </div>
          <div className="flex gap-4">
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierPhone">Phone</label>
              <InputText id="supplierPhone" value={dialog.form.phone}
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, phone: e.target.value } }))} />
            </div>
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierBooker">Booker Phone</label>
              <InputText id="supplierBooker" value={dialog.form.booker}
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, booker: e.target.value } }))} />
            </div>
          </div>
          <div className="flex gap-4">
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierAccountNumber">Account Number</label>
              <InputText id="supplierAccountNumber" value={dialog.form.accountNumber}
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, accountNumber: e.target.value } }))} />
            </div>
            <div className="flex flex-col gap-2 w-full">
              <label htmlFor="supplierNtn">NTN Number</label>
              <InputText id="supplierNtn" value={dialog.form.ntn}
                onChange={(e) => setDialog((d) => ({ ...d, form: { ...d.form, ntn: e.target.value } }))} />
            </div>
          </div>
          <div className="flex gap-2 justify-end">
            <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={hide} />
            <Button type="submit" label="Save" icon="pi pi-check" loading={isLoading} disabled={!dialog.form.title.trim()} size="small" />
          </div>
        </form>
      </Dialog>
      {canManagePurchase && (
        <DistributorLedgerDialog
          visible={ledgerDialog.visible}
          distributor={ledgerDialog.row}
          onHide={() => setLedgerDialog({ visible: false, row: null })}
          onSuccess={(updated) => { setLedgerDialog((d) => ({ ...d, row: updated })); refresh(); }}
        />
      )}
    </div>
  );
};
