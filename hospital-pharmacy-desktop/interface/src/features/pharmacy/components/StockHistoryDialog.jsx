import { useContext, useEffect, useState } from "react";
import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { usePharmacy } from "../hooks/usePharmacy";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const ACTION_LABELS = {
  CREATE: { label: "Batch created", severity: "info" },
  UPDATE: { label: "Updated", severity: "warning" },
  PURCHASE_PRICING_SET: { label: "Purchase pricing set", severity: "help" },
  DISPENSE: { label: "Dispensed", severity: "danger" },
  RETURN_TO_STOCK: { label: "Returned to stock", severity: "success" },
  DELETE: { label: "Batch deleted", severity: "danger" },
};

const FIELD_LABELS = {
  regularStock: "Regular stock", bonusStock: "Bonus stock", subQuantity: "Loose stock",
  totalStock: "Total (packs)", totalPacking: "Total (units)", stockWarning: "Low-stock warning",
  purchasePrice: "Purchase price", retailPrice: "Sale price", tradePrice: "Trade price",
  decreaseSalePercent: "Decrease sale %", withHoldingTax: "Withholding tax",
  batchNumber: "Batch number", expiryDate: "Expiry date", status: "Status",
};

/** One stock batch's full audit trail — who changed what, and when. Cost fields arrive already
 * redacted by the server for anyone without purchase-pricing access, same as everywhere else. */
export const StockHistoryDialog = ({ visible, stock, onHide }) => {
  const { getStockHistory, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [history, setHistory] = useState([]);

  useEffect(() => {
    if (!visible || !stock) return;
    (async () => {
      try {
        const res = await getStockHistory(stock._id);
        setHistory(res?.history || []);
      } catch (error) {
        showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load history", life: 4000 });
      }
    })();
  }, [visible, stock]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <Dialog visible={visible} style={{ width: "36rem" }} header={`Batch History — ${stock?.product?.name || ""} (${stock?.batchNumber || ""})`}
      modal draggable={false} onHide={onHide}>
      {isLoading && !history.length ? (
        <div className="text-sm text-gray-400 py-6 text-center">Loading…</div>
      ) : !history.length ? (
        <div className="text-sm text-gray-500 py-6 text-center">No history recorded for this batch yet.</div>
      ) : (
        <div className="flex flex-col gap-3 max-h-[28rem] overflow-y-auto pr-1">
          {history.map((h) => {
            const meta = ACTION_LABELS[h.action] || { label: h.action, severity: "info" };
            const changeEntries = Object.entries(h.changes || {});
            return (
              <div key={h._id} className="border border-gray-100 rounded-lg p-3">
                <div className="flex items-center justify-between mb-1">
                  <Tag severity={meta.severity} value={meta.label} />
                  <span className="text-xs text-gray-400">{new Date(h.createdAt).toLocaleString()}</span>
                </div>
                <div className="text-xs text-gray-500">by {h.performedBy?.username || "Unknown"}</div>
                {h.reason && <div className="text-xs text-gray-500 italic mt-1">"{h.reason}"</div>}
                {changeEntries.length > 0 && (
                  <table className="w-full text-xs mt-2">
                    <tbody>
                      {changeEntries.map(([field, { old: o, new: n }]) => (
                        <tr key={field} className="border-t border-gray-50">
                          <td className="py-1 text-gray-500">{FIELD_LABELS[field] || field}</td>
                          <td className="py-1 text-gray-400">{`${o ?? "—"}`}</td>
                          <td className="py-1 px-1 text-gray-400">→</td>
                          <td className="py-1 font-semibold">{`${n ?? "—"}`}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                )}
              </div>
            );
          })}
        </div>
      )}
    </Dialog>
  );
};
