import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { Calendar } from "primereact/calendar";
import { Button } from "primereact/button";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Super-Admin-only: purchase price, trade price, decrease-sale % and withholding tax for one stock
 * batch — the hospital's own procurement cost, entered separately from the pharmacist's Add Stock
 * form and never gating it. This is the one screen in the whole module the pharmacist never sees.
 */
export const PurchasePricingDialog = ({ visible, stock, onHide, onSuccess }) => {
  const [form, setForm] = useState({ purchasePrice: 0, tradePrice: 0, decreaseSalePercent: 0, withHoldingTax: 0, purchaseDate: null });
  const { setStockPurchase, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    if (visible && stock) {
      setForm({
        purchasePrice: stock.purchasePrice || 0, tradePrice: stock.tradePrice || 0,
        decreaseSalePercent: stock.decreaseSalePercent || 0, withHoldingTax: stock.withHoldingTax || 0,
        // Defaults to today on a batch priced for the first time — most purchases are logged same-day.
        purchaseDate: stock.purchaseDate ? new Date(stock.purchaseDate) : new Date(),
      });
    }
  }, [visible, stock]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      const payload = { ...form, purchaseDate: form.purchaseDate ? form.purchaseDate.toISOString().slice(0, 10) : null };
      const res = await setStockPurchase(stock._id, payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to save purchase pricing", life: 4000 });
    }
  };

  return (
    <Dialog visible={visible} style={{ width: "28rem" }} header={`Purchase Pricing — ${stock?.product?.name || ""}`}
      modal draggable={false} onHide={onHide}>
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <div className="text-sm text-gray-500">Batch {stock?.batchNumber} · Super Admin only — never shown to the pharmacist.</div>
        <div className="flex flex-col gap-2">
          <label htmlFor="purchaseDate">Purchase Date</label>
          <Calendar id="purchaseDate" value={form.purchaseDate} onChange={(e) => set({ purchaseDate: e.value })}
            dateFormat="dd M yy" showIcon maxDate={new Date()} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="purchasePrice">Purchase Price (per pack)</label>
          <InputNumber id="purchasePrice" value={form.purchasePrice} min={0} mode="currency" currency="PKR" locale="en-PK"
            onValueChange={(e) => set({ purchasePrice: e.value ?? 0 })} />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="tradePrice">Trade Price (per pack)</label>
          <InputNumber id="tradePrice" value={form.tradePrice} min={0} mode="currency" currency="PKR" locale="en-PK"
            onValueChange={(e) => set({ tradePrice: e.value ?? 0 })} />
        </div>
        <div className="grid grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="decreaseSalePercent">Decrease Sale %</label>
            <InputNumber id="decreaseSalePercent" value={form.decreaseSalePercent} min={0} max={100} suffix="%"
              onValueChange={(e) => set({ decreaseSalePercent: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="withHoldingTax">Withholding Tax</label>
            <InputNumber id="withHoldingTax" value={form.withHoldingTax} min={0} mode="currency" currency="PKR" locale="en-PK"
              onValueChange={(e) => set({ withHoldingTax: e.value ?? 0 })} />
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" onClick={onHide} />
          <Button type="submit" label="Save" icon="pi pi-check" loading={isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
