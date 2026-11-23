import { useEffect, useState } from "react";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { lmApi, errorText } from "../../api/lmApi";
import { parsePrice, pkr } from "../../utils/priceListHelpers";

/**
 * Super Admin: change the price of one test. The price is stored in Hospital Setup (the number billing uses);
 * the laboratory keeps no copy. `item` = { id, name, price, demoPrice } or null (closed). A price of 0 makes the test free,
 * so it must be confirmed explicitly.
 */
export const PriceEditDialog = ({ item, onHide, onSaved }) => {
  const [value, setValue] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [zeroOk, setZeroOk] = useState(false);
  useEffect(() => { setValue(item ? String(item.price ?? "") : ""); setError(""); setZeroOk(false); }, [item]);
  const parsed = parsePrice(value);

  const save = async () => {
    setError("");
    if (!parsed.ok) { setError(parsed.error); return; }
    if (parsed.zero && !zeroOk) { setError("A price of 0 makes this test free. Tick the confirmation to save it."); return; }
    setSaving(true);
    try { await lmApi.config.setPrice(item.id, parsed.value, parsed.zero); onSaved?.(); onHide(); } catch (e) { setError(errorText(e)); } finally { setSaving(false); }
  };

  return (
    <Dialog header={item ? `Price: ${item.name}` : "Price"} visible={!!item} onHide={onHide} style={{ width: "26rem" }}
      footer={<div className="flex justify-end gap-2"><Button label="Cancel" text onClick={onHide} /><Button label="Save price" icon="pi pi-check" onClick={save} loading={saving} /></div>}>
      {item && (
        <div className="space-y-3">
          {error && <div className="p-2 rounded bg-red-50 text-red-700 text-sm">{error}</div>}
          {item.demoPrice && <div className="p-2 rounded bg-amber-50 text-amber-800 text-sm">This is a DEMO price from the starter catalogue, not an official hospital price.</div>}
          <div>
            <label className="block text-sm font-medium mb-1">Price (PKR)</label>
            <InputText value={value} onChange={(e) => setValue(e.target.value)} className="w-full font-mono" inputMode="decimal" autoFocus onKeyDown={(e) => { if (e.key === "Enter") save(); }} />
            {parsed.ok && !parsed.zero && <div className="text-xs text-gray-500 mt-1">{pkr(parsed.value)}</div>}
          </div>
          {parsed.ok && parsed.zero && (
            <label className="flex items-start gap-2 text-sm text-amber-800"><Checkbox checked={zeroOk} onChange={(e) => setZeroOk(!!e.checked)} /><span>I confirm this test is free of charge (PKR 0).</span></label>
          )}
          <p className="text-xs text-gray-500">This updates the price in Hospital Setup, so billing uses the new price for new visits. Visits already billed keep the price they were billed at.</p>
        </div>
      )}
    </Dialog>
  );
};
