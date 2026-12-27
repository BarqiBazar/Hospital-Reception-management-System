import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const EMPTY = { addRegularStock: 0, addBonusStock: 0, addSubQuantity: 0, reason: "" };
const fmtDate = (iso) => (iso ? new Date(iso).toLocaleDateString() : "—");

/**
 * Add more of an existing batch — new stock physically arrived. Unlike Edit Stock (which overwrites
 * absolute quantities), every field here is a DELTA: what's typed is ADDED to what the batch already
 * has. Batch number, expiry, supplier and price are untouched; use Edit Stock for those.
 */
export const RestockDialog = ({ visible, stock, onHide, onSuccess }) => {
  const [form, setForm] = useState(EMPTY);
  const { restockStock, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => { if (visible) setForm(EMPTY); }, [visible, stock]);

  const set = (patch) => setForm((f) => ({ ...f, ...patch }));
  const addRegular = Number(form.addRegularStock) || 0;
  const addBonus = Number(form.addBonusStock) || 0;
  const addLoose = Number(form.addSubQuantity) || 0;
  const isValid = addRegular > 0 || addBonus > 0 || addLoose > 0;

  // Same pack math the server uses (computeStockTotals), for an at-a-glance preview only.
  const packing = Number(stock?.product?.packing) || 1;
  const currentTotal = Number(stock?.totalStock) || 0;
  const addedAsPacks = addRegular + addBonus + (packing > 0 ? addLoose / packing : 0);
  const newTotal = currentTotal + addedAsPacks;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isValid) return;
    try {
      const res = await restockStock(stock._id, form);
      showGlobalToast({ severity: "success", summary: "Success", detail: res?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to restock", life: 4000 });
    }
  };

  return (
    <Dialog visible={visible} style={{ width: "34rem" }} breakpoints={{ "768px": "92vw" }}
      header={
        <div className="flex items-center gap-2">
          <i className="pi pi-box text-blue-500" />
          <span>Restock — {stock?.product?.name || ""}</span>
        </div>
      }
      modal draggable={false} onHide={onHide}>
      <form onSubmit={handleSubmit} className="space-y-4 pt-1">
        <div className="rounded-lg border border-gray-200 bg-gray-50 px-4 py-3 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm">
          <div><span className="text-gray-500">Batch</span> <span className="font-medium">{stock?.batchNumber || "—"}</span></div>
          <div><span className="text-gray-500">Expiry</span> <span className="font-medium">{fmtDate(stock?.expiryDate)}</span></div>
          <div><span className="text-gray-500">Supplier</span> <span className="font-medium">{stock?.distributor?.title || "—"}</span></div>
          <div className="ml-auto flex items-center gap-2">
            <span className="text-gray-500">Currently in hand</span>
            <Tag severity={currentTotal > 0 ? "warning" : "danger"} value={`${currentTotal} pack(s)`} />
          </div>
        </div>

        <p className="text-sm text-gray-500 -mt-1">
          Enter how much new stock just arrived — it's <strong>added</strong> to what's already there, not replaced.
        </p>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="rRegular" className="flex items-center gap-1.5">
              <i className="pi pi-inbox text-gray-400" style={{ fontSize: "0.8rem" }} />
              Add Packs
            </label>
            <InputNumber id="rRegular" value={form.addRegularStock} min={0} inputClassName="text-center"
              onValueChange={(e) => set({ addRegularStock: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="rBonus" className="flex items-center gap-1.5">
              <i className="pi pi-gift text-gray-400" style={{ fontSize: "0.8rem" }} />
              Add Bonus
            </label>
            <InputNumber id="rBonus" value={form.addBonusStock} min={0} inputClassName="text-center"
              onValueChange={(e) => set({ addBonusStock: e.value ?? 0 })} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="rLoose" className="flex items-center gap-1.5">
              <i className="pi pi-th-large text-gray-400" style={{ fontSize: "0.8rem" }} />
              Add Loose Units
            </label>
            <InputNumber id="rLoose" value={form.addSubQuantity} min={0} inputClassName="text-center"
              onValueChange={(e) => set({ addSubQuantity: e.value ?? 0 })} />
          </div>
        </div>

        {isValid && (
          <div className="flex items-center gap-2 rounded-lg bg-green-50 border border-green-200 px-4 py-2.5 text-sm text-green-700">
            <i className="pi pi-arrow-right" />
            <span>New total after this restock: <strong>{Number(newTotal.toFixed(2))} pack(s)</strong></span>
          </div>
        )}

        <div className="flex flex-col gap-2">
          <label htmlFor="rReason">Note (optional)</label>
          <InputTextarea id="rReason" rows={2} value={form.reason} onChange={(e) => set({ reason: e.target.value })}
            placeholder="e.g. new delivery from supplier" />
        </div>
        <div className="flex gap-2 justify-end pt-1">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label="Restock" icon="pi pi-plus" loading={isLoading} disabled={!isValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
