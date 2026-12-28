import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";
import { Message } from "primereact/message";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const EMPTY = {
  product_id: "", distributor_id: "", batchNumber: "", expiryDate: null,
  regularStock: 0, bonusStock: 0, subQuantity: 0, stockWarning: 0, barcode: "", qrCode: "", retailPrice: null,
};

const toDate = (v) => (v ? new Date(v) : null);
const toIso = (d) => (d ? new Date(d).toISOString().slice(0, 10) : null);

/**
 * Add/Edit a stock batch. The sale price lives right here (per project decision): required when
 * the hospital is private, not shown at all when the hospital is government — nothing is ever
 * charged there. Purchase/trade price are never on this form — see PurchasePricingDialog.
 */
export const StockFormDialog = ({ visible, stock, products, distributors, hospitalType, onHide, onSuccess }) => {
  const [form, setForm] = useState(EMPTY);
  const [scanBarcodeInput, setScanBarcodeInput] = useState("");
  const [scanQrInput, setScanQrInput] = useState("");
  const { createStock, updateStock, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const isEdit = !!stock?._id;
  const isPrivate = hospitalType === "private";

  // Scanning the medicine's OWN barcode or QR code (new stock only — the medicine can't be changed
  // once a batch exists) selects the Medicine field instantly, same mechanism as the Dispense screen's
  // scan box. Two separate boxes because a medicine may carry either or both codes.
  const handleScan = (field, value, clear) => {
    const code = value.trim();
    if (!code) return;
    const match = products.find((p) => p[field] && p[field] === code);
    if (match) { set({ product_id: match._id }); clear(); }
    else showGlobalToast({ severity: "warn", summary: "No match", detail: `No medicine found for that ${field === "barcode" ? "barcode" : "QR code"}.`, life: 3500 });
  };
  const handleScanBarcodeEnter = (e) => { if (e.key === "Enter") handleScan("barcode", scanBarcodeInput, () => setScanBarcodeInput("")); };
  const handleScanQrEnter = (e) => { if (e.key === "Enter") handleScan("qrCode", scanQrInput, () => setScanQrInput("")); };

  useEffect(() => {
    if (visible) {
      setForm(isEdit ? {
        product_id: stock.product_id || "", distributor_id: stock.distributor_id || "",
        batchNumber: stock.batchNumber || "", expiryDate: toDate(stock.expiryDate),
        regularStock: stock.regularStock ?? 0, bonusStock: stock.bonusStock ?? 0, subQuantity: stock.subQuantity ?? 0,
        stockWarning: stock.stockWarning ?? 0, barcode: stock.barcode || "", qrCode: stock.qrCode || "",
        retailPrice: stock.retailPrice || null,
      } : EMPTY);
      setScanBarcodeInput("");
      setScanQrInput("");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible, stock]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const isValid = !!form.product_id && (!isPrivate || !!form.distributor_id) && form.batchNumber.trim().length > 0
    && !!form.expiryDate && (!isPrivate || Number(form.retailPrice) > 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValid) return;
    const payload = { ...form, batchNumber: form.batchNumber.trim(), expiryDate: toIso(form.expiryDate) };
    if (!isPrivate) delete payload.retailPrice; // government: nothing to charge, nothing to send
    try {
      const res = isEdit ? await updateStock(stock._id, payload) : await createStock(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to save stock", life: 4000 });
    }
  };

  return (
    <Dialog visible={visible} style={{ width: "42rem" }} breakpoints={{ "960px": "90vw" }}
      header={isEdit ? "Edit Stock" : "Add Stock"} modal draggable={false} onHide={onHide}>
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        {!isEdit && (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <label htmlFor="sScanBarcode" className="flex items-center gap-1.5">
                <i className="pi pi-barcode" style={{ fontSize: "0.8rem" }} />
                Scan Barcode
              </label>
              <InputText id="sScanBarcode" value={scanBarcodeInput} onChange={(e) => setScanBarcodeInput(e.target.value)}
                onKeyDown={handleScanBarcodeEnter} placeholder="Scan the medicine's barcode to select it…" />
            </div>
            <div className="flex flex-col gap-2">
              <label htmlFor="sScanQr" className="flex items-center gap-1.5">
                <i className="pi pi-qrcode" style={{ fontSize: "0.8rem" }} />
                Scan QR Code
              </label>
              <InputText id="sScanQr" value={scanQrInput} onChange={(e) => setScanQrInput(e.target.value)}
                onKeyDown={handleScanQrEnter} placeholder="Scan the medicine's QR code to select it…" />
            </div>
          </div>
        )}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="sProduct">Medicine *</label>
            <Dropdown id="sProduct" value={form.product_id} options={products} optionLabel="name" optionValue="_id"
              placeholder="Select a medicine" filter disabled={isEdit} onChange={(e) => set({ product_id: e.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sDistributor">Supplier{isPrivate ? " *" : ""}</label>
            <Dropdown id="sDistributor" value={form.distributor_id} options={distributors} optionLabel="title" optionValue="_id"
              placeholder={isPrivate ? "Select a supplier" : "Select a supplier (optional)"} filter showClear={!isPrivate}
              onChange={(e) => set({ distributor_id: e.value ?? "" })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sBatch">Batch Number *</label>
            <InputText id="sBatch" value={form.batchNumber} onChange={(e) => set({ batchNumber: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sExpiry">Expiry Date *</label>
            <Calendar id="sExpiry" value={form.expiryDate} onChange={(e) => set({ expiryDate: e.value })} dateFormat="dd-M-yy" showIcon />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sRegular">Quantity Received (packs)</label>
            <InputNumber id="sRegular" value={form.regularStock} min={0} onValueChange={(e) => set({ regularStock: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sBonus">Bonus (packs)</label>
            <InputNumber id="sBonus" value={form.bonusStock} min={0} onValueChange={(e) => set({ bonusStock: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sLoose">Loose Units (not a full pack)</label>
            <InputNumber id="sLoose" value={form.subQuantity} min={0} onValueChange={(e) => set({ subQuantity: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sWarning">Low-Stock Warning At</label>
            <InputNumber id="sWarning" value={form.stockWarning} min={0} onValueChange={(e) => set({ stockWarning: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sBarcode">Barcode</label>
            <InputText id="sBarcode" value={form.barcode} onChange={(e) => set({ barcode: e.target.value })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="sQr">QR Code</label>
            <InputText id="sQr" value={form.qrCode} onChange={(e) => set({ qrCode: e.target.value })} />
          </div>

          {isPrivate ? (
            <div className="flex flex-col gap-2 sm:col-span-2">
              <label htmlFor="sRetail">Sale Price (per pack) *</label>
              <InputNumber id="sRetail" value={form.retailPrice} min={0} mode="currency" currency="PKR" locale="en-PK"
                onValueChange={(e) => set({ retailPrice: e.value ?? null })} />
              <small className="text-gray-500">This is what the patient pays — required for a private hospital.</small>
            </div>
          ) : (
            <div className="sm:col-span-2">
              <Message severity="info" text="Government hospital: medicines are free. No sale price is needed." className="w-full" />
            </div>
          )}
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label={isEdit ? "Save Changes" : "Add Stock"} icon={isEdit ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading} disabled={!isValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
