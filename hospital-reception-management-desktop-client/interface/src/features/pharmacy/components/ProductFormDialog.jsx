import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Checkbox } from "primereact/checkbox";
import { Button } from "primereact/button";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const DOSAGE_FORM_OPTIONS = [
  "Tablet", "Capsule", "Syrup", "Injection", "Drops", "Ointment", "Cream", "Inhaler", "Suspension", "Other",
].map((v) => ({ label: v, value: v }));

const EMPTY = {
  name: "", category_id: "", formula: "", company: "", packing: 1, doses: "",
  strength: "", dosageForm: "", scheduleFlag: false, barcode: "", qrCode: "", shelfNumber: "",
};

/** Add/Edit medicine (or injection) dialog. `product` present = edit mode. No price field here —
 * pricing lives entirely on the stock batch. */
export const ProductFormDialog = ({ visible, product, categories, onHide, onSuccess }) => {
  const [form, setForm] = useState(EMPTY);
  const { createProduct, updateProduct, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const isEdit = !!product?._id;

  useEffect(() => {
    if (visible) {
      setForm(isEdit ? {
        name: product.name || "", category_id: product.category_id || "", formula: product.formula || "",
        company: product.company || "", packing: product.packing ?? 1, doses: product.doses || "",
        strength: product.strength || "", dosageForm: product.dosageForm || "", scheduleFlag: !!product.scheduleFlag,
        barcode: product.barcode || "", qrCode: product.qrCode || "", shelfNumber: product.shelfNumber || "",
      } : EMPTY);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, product]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const isValid = form.name.trim().length > 0 && !!form.category_id;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValid) return;
    const payload = { ...form, name: form.name.trim(), packing: Number(form.packing) || 1 };
    try {
      const res = isEdit ? await updateProduct(product._id, payload) : await createProduct(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to save medicine", life: 4000 });
    }
  };

  return (
    <Dialog visible={visible} style={{ width: "40rem" }} breakpoints={{ "960px": "90vw" }}
      header={isEdit ? "Edit Medicine" : "Add Medicine / Injection"} modal draggable={false} onHide={onHide}>
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="pName">Medicine Name *</label>
            <InputText id="pName" value={form.name} onChange={(e) => set({ name: e.target.value })} autoFocus />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pCategory">Category *</label>
            <Dropdown id="pCategory" value={form.category_id} options={categories}
              optionLabel="name" optionValue="_id" placeholder="Select a category"
              onChange={(e) => set({ category_id: e.value })} filter />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pFormula">Generic Name / Formula</label>
            <InputText id="pFormula" value={form.formula} onChange={(e) => set({ formula: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pCompany">Company</label>
            <InputText id="pCompany" value={form.company} onChange={(e) => set({ company: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pDosageForm">Dosage Form</label>
            <Dropdown id="pDosageForm" value={form.dosageForm} options={DOSAGE_FORM_OPTIONS} editable
              placeholder="e.g. Tablet" onChange={(e) => set({ dosageForm: e.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pStrength">Strength</label>
            <InputText id="pStrength" placeholder="e.g. 500mg" value={form.strength} onChange={(e) => set({ strength: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pPacking">Packing (units per pack)</label>
            <InputNumber id="pPacking" value={form.packing} min={1} onValueChange={(e) => set({ packing: e.value ?? 1 })} />
            <small className="text-gray-500">e.g. 10 tablets in a strip, 100 ml in a bottle.</small>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pDoses">Doses / Usage note</label>
            <InputText id="pDoses" value={form.doses} onChange={(e) => set({ doses: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pBarcode">Barcode</label>
            <InputText id="pBarcode" value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pQrCode">QR Code</label>
            <InputText id="pQrCode" value={form.qrCode} onChange={(e) => set({ qrCode: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="pShelf">Shelf Number</label>
            <InputText id="pShelf" value={form.shelfNumber} onChange={(e) => set({ shelfNumber: e.target.value })} />
          </div>
          <div className="flex items-center gap-2 sm:col-span-2">
            <Checkbox inputId="pSchedule" checked={form.scheduleFlag} onChange={(e) => set({ scheduleFlag: !!e.checked })} />
            <label htmlFor="pSchedule">Prescription required (Rx)</label>
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label={isEdit ? "Save Changes" : "Add Medicine"} icon={isEdit ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading} disabled={!isValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
