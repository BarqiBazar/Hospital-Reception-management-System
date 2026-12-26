import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { SectionHeader } from "@/features/workspace/components/dashboardKit";
import { usePharmacy } from "../hooks/usePharmacy";
import { patientApi } from "@/features/patients/api/patientApi";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const fmtMoney = (n) => `Rs ${Number(n || 0).toLocaleString()}`;

// Dosage form -> what to call one loose unit of it, for "10 tablets" instead of "10 pieces".
const LOOSE_WORD = { Tablet: "tablet", Capsule: "capsule", Drops: "ml", Syrup: "ml", Injection: "vial", Suspension: "ml" };
const looseWord = (product) => LOOSE_WORD[product?.dosageForm] || "piece";

/**
 * Dispense medicine against a real, already-registered HRMS patient — no walk-ins, ever. The patient
 * field doubles as a barcode/QR scan target: every HRMS receipt already carries the patient's printed
 * ID as a QR code (see PageSlip.jsx), and a USB/handheld scanner just types that text into whichever
 * field is focused and sends Enter — same mechanism the Lab module's Sample lookup relies on. So this
 * input needs no camera or special driver: stay focused on it, scan the receipt, and the patient
 * resolves immediately on the scanner's Enter keystroke, exactly as if you had typed the ID and pressed
 * Enter yourself.
 */
export const DispensePanel = ({ hospitalType }) => {
  const { getStock, createDispense, isLoading } = usePharmacy();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [stock, setStock] = useState([]);
  const refreshStock = async () => {
    try {
      const r = await getStock();
      setStock((r?.stock || []).filter((s) => s.totalStock > 0));
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to load stock", life: 4000 });
    }
  };
  useEffect(() => { refreshStock(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- Patient search / scan (mandatory; the printed patient ID or name) ----
  const [query, setQuery] = useState("");
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [patient, setPatient] = useState(null);
  const scanRef = useRef(null);

  useEffect(() => {
    const text = query.trim();
    if (patient || text.length < 2) { setResults([]); return undefined; }
    let live = true;
    setSearching(true);
    const t = setTimeout(async () => {
      try {
        const r = await patientApi.getAll(0, 8, "patient_id", "-1", text);
        if (live) setResults(r?.patients || []);
      } catch { if (live) setResults([]); }
      finally { if (live) setSearching(false); }
    }, 300);
    return () => { live = false; clearTimeout(t); };
  }, [query, patient]);

  const pickPatient = (p) => { setPatient(p); setQuery(""); setResults([]); };
  const clearPatient = () => {
    setPatient(null); setQuery(""); setResults([]); setBasket([]);
    setTimeout(() => scanRef.current?.focus(), 0);
  };

  // A scanner types the whole code then sends Enter. On Enter: if the text matches a known patient ID
  // exactly, select it at once — no click needed. Otherwise fetch a fresh exact-ID match (the scan may
  // have beaten the debounced search), and only fall back to "no match" once that also comes up empty.
  const handleScanEnter = async (e) => {
    if (e.key !== "Enter") return;
    const text = query.trim();
    if (!text) return;
    const exact = results.find((p) => p.patient_id?.toLowerCase() === text.toLowerCase());
    if (exact) { pickPatient(exact); return; }
    try {
      const r = await patientApi.getAll(0, 5, "patient_id", "-1", text);
      const found = (r?.patients || []).find((p) => p.patient_id?.toLowerCase() === text.toLowerCase()) || (r?.patients || [])[0];
      if (found) pickPatient(found);
      else showGlobalToast({ severity: "warn", summary: "No match", detail: `No patient found for "${text}".`, life: 3000 });
    } catch { /* debounced search above will show the normal dropdown */ }
  };

  // ---- Basket ----
  const [basket, setBasket] = useState([]);
  const [pickStockId, setPickStockId] = useState(null);
  const [pickQty, setPickQty] = useState(1);
  const [pickUnit, setPickUnit] = useState("pack");

  const pickedStock = stock.find((x) => x._id === pickStockId);
  const pickedPacking = Number(pickedStock?.product?.packing) || 1;
  useEffect(() => { setPickUnit("pack"); setPickQty(1); }, [pickStockId]);

  const stockOptions = useMemo(
    () => stock
      .filter((s) => !basket.some((b) => b.stock_id === s._id))
      .map((s) => {
        const packing = Number(s.product?.packing) || 1;
        const detail = packing > 1 ? `${s.totalStock} pack(s) · ${s.totalPacking} ${looseWord(s.product)}(s) left` : `${s.totalStock} left`;
        return { label: `${s.product?.name || "Medicine"} — Batch ${s.batchNumber} (${detail})`, value: s._id };
      }),
    [stock, basket]
  );

  const addToBasket = () => {
    const s = stock.find((x) => x._id === pickStockId);
    if (!s) return;
    const qty = Number(pickQty) || 0;
    if (qty <= 0) return;
    const packing = Number(s.product?.packing) || 1;
    const qtyUnits = pickUnit === "piece" ? qty : qty * packing;
    if (qtyUnits > s.totalPacking) {
      showGlobalToast({ severity: "warn", summary: "Not enough stock", detail: `Only ${s.totalPacking} ${looseWord(s.product)}(s) left in batch ${s.batchNumber}.`, life: 4000 });
      return;
    }
    const packPrice = hospitalType === "private" ? Number(s.retailPrice) || 0 : 0;
    setBasket((b) => [...b, {
      stock_id: s._id, name: s.product?.name || "Medicine", batchNumber: s.batchNumber,
      qty, unit: pickUnit, unitWord: looseWord(s.product), packing,
      unitPrice: pickUnit === "piece" ? packPrice / packing : packPrice,
    }]);
    setPickStockId(null);
    setPickQty(1);
    setPickUnit("pack");
  };
  const removeFromBasket = (stock_id) => setBasket((b) => b.filter((x) => x.stock_id !== stock_id));

  const total = basket.reduce((s, b) => s + b.unitPrice * b.qty, 0);

  const submit = async () => {
    if (!patient) return;
    if (basket.length === 0) {
      showGlobalToast({ severity: "warn", summary: "Nothing to dispense", detail: "Add at least one medicine first.", life: 3000 });
      return;
    }
    try {
      const res = await createDispense({
        patient_id: patient._id,
        items: basket.map((b) => ({ stock_id: b.stock_id, qty: b.qty, unit: b.unit })),
      });
      showGlobalToast({ severity: "success", summary: "Dispensed", detail: res?.message || "Medicine dispensed successfully", life: 3000 });
      setBasket([]);
      clearPatient();
      refreshStock();
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message || "Failed to dispense medicine", life: 4000 });
    }
  };

  return (
    <div className="flex flex-col gap-4">
      {/* Patient — mandatory, searched from the real HRMS patient list, or scanned off the receipt QR. */}
      <div className="card p-4 border border-gray-100 shadow-sm">
        <SectionHeader icon="pi pi-user" title="Patient" />
        {!patient && (
          <div className="flex items-center gap-1.5 text-xs text-gray-400 mb-2">
            <i className="pi pi-qrcode" style={{ fontSize: "0.8rem" }} />
            <span>Scan the receipt QR, or search by name / ID</span>
          </div>
        )}
        {!patient ? (
          <div className="relative max-w-md">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none text-gray-400">
              <i className={searching ? "pi pi-spin pi-spinner" : "pi pi-search"} style={{ fontSize: "0.9rem" }} />
            </span>
            <InputText
              ref={scanRef}
              className="w-full"
              style={{ paddingLeft: "2.2rem" }}
              autoFocus
              placeholder="Scan receipt QR or type patient ID / name…"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={handleScanEnter}
            />
            {results.length > 0 && query.trim().length >= 2 && (
              <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg max-h-64 overflow-auto">
                {results.map((p) => (
                  <button key={p._id} type="button" onClick={() => pickPatient(p)}
                    className="w-full text-left px-3 py-2 hover:bg-blue-50 border-b border-gray-50 last:border-0">
                    <div className="font-medium text-sm">{p.name}</div>
                    <div className="text-xs text-gray-500 font-mono">{p.patient_id}{p.phone ? ` · ${p.phone}` : ""}</div>
                  </button>
                ))}
              </div>
            )}
            {!searching && results.length === 0 && query.trim().length >= 2 && (
              <div className="absolute z-10 mt-1 w-full bg-white border border-gray-200 rounded-lg shadow-lg px-3 py-2 text-sm text-gray-400">
                No patient found.
              </div>
            )}
          </div>
        ) : (
          <div className="flex items-center justify-between bg-blue-50 border border-blue-200 rounded-xl px-4 py-3 max-w-md">
            <div className="flex items-center gap-3">
              <span className="flex items-center justify-center h-10 w-10 rounded-full bg-blue-600 text-white font-bold shrink-0">
                {(patient.name || "?").slice(0, 1).toUpperCase()}
              </span>
              <div>
                <div className="font-semibold leading-tight">{patient.name}</div>
                <div className="text-xs text-gray-500 font-mono">{patient.patient_id}{patient.phone ? ` · ${patient.phone}` : ""}</div>
              </div>
            </div>
            <Button icon="pi pi-times" rounded text size="small" onClick={clearPatient} />
          </div>
        )}
      </div>

      {/* Basket — disabled until a patient is picked. */}
      <div className="card p-4 border border-gray-100 shadow-sm">
        <SectionHeader icon="pi pi-box" title="Add Medicine" />
        <div className="bg-gray-50 border border-gray-100 rounded-lg p-3 mb-4">
          <div className="flex flex-wrap items-end gap-3">
            <div className="w-96 max-w-full">
              <label className="block text-xs text-gray-500 mb-1">Medicine batch</label>
              <Dropdown
                value={pickStockId}
                options={stockOptions}
                onChange={(e) => setPickStockId(e.value)}
                placeholder="Select a medicine batch"
                filter
                disabled={!patient}
                className="w-full"
              />
            </div>
            <div className="w-28">
              <label className="block text-xs text-gray-500 mb-1">Quantity</label>
              <InputNumber value={pickQty} onValueChange={(e) => setPickQty(e.value)} min={1} showButtons disabled={!patient} className="w-full" />
            </div>
            {pickedPacking > 1 && (
              <div>
                <label className="block text-xs text-gray-500 mb-1">Unit</label>
                <SelectButton
                  value={pickUnit}
                  onChange={(e) => e.value && setPickUnit(e.value)}
                  options={[{ label: "Pack(s)", value: "pack" }, { label: `${looseWord(pickedStock?.product)}(s)`, value: "piece" }]}
                  disabled={!patient}
                />
              </div>
            )}
            <Button label="Add" icon="pi pi-plus" disabled={!patient || !pickStockId} onClick={addToBasket} />
          </div>
          {pickedPacking > 1 && pickUnit === "piece" && (
            <div className="text-xs text-gray-400 mt-2">
              Loose {looseWord(pickedStock?.product)}s are taken out of a pack as needed; the rest stays in stock for the next patient.
            </div>
          )}
        </div>

        <DataTable value={basket} emptyMessage="No medicines added yet." size="small" stripedRows
          className="border border-gray-100 rounded-lg overflow-hidden">
          <Column field="name" header="Medicine" />
          <Column field="batchNumber" header="Batch" />
          <Column header="Qty" body={(r) => `${r.qty} ${r.unit === "piece" ? `${r.unitWord}(s)` : "pack(s)"}`} />
          {hospitalType === "private" && <Column header="Unit Price" body={(r) => fmtMoney(r.unitPrice)} />}
          {hospitalType === "private" && <Column header="Line Total" body={(r) => fmtMoney(r.unitPrice * r.qty)} />}
          <Column header="" body={(r) => <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => removeFromBasket(r.stock_id)} />} style={{ width: "3rem" }} />
        </DataTable>

        <div className="flex items-center justify-between mt-4 pt-3 border-t border-gray-100">
          <div>
            {hospitalType === "private" ? (
              <span className="text-lg font-bold">Total: {fmtMoney(total)}</span>
            ) : (
              <Tag severity="success" value="Government hospital — free of charge" />
            )}
          </div>
          <Button label="Dispense" icon="pi pi-check" loading={isLoading} disabled={!patient || basket.length === 0} onClick={submit} />
        </div>
      </div>
    </div>
  );
};
