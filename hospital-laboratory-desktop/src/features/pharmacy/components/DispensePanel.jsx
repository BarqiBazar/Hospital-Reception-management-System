import { useContext, useEffect, useMemo, useRef, useState } from "react";
import { InputNumber } from "primereact/inputnumber";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { SelectButton } from "primereact/selectbutton";
import { Button } from "primereact/button";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { SectionHeader } from "@/features/workspace/components/dashboardKit";
import { DebouncedSearch } from "@/components/DebouncedSearch";
import { usePharmacy } from "../hooks/usePharmacy";
import { usePatient } from "@/features/patients/hooks/usePatient";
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
  const { getStock, createDispense, scanBarcode, isLoading } = usePharmacy();
  // The exact same patient search the main Patients directory uses (usePatient -> patientApi.getAll
  // -> server's searchPatientIds), which runs on the real in-memory PatientSearchIndex
  // (server/utils/patientSearchIndex.js) rather than a second, divergent lookup — same index, same
  // name/ID matching rules, everywhere a patient is found in this app.
  const { getAllPatients } = usePatient();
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
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [patient, setPatient] = useState(null);
  const [searchBoxKey, setSearchBoxKey] = useState(0); // bump to remount DebouncedSearch (clears + refocuses it)
  const loadSeqRef = useRef(0); // monotonic guard against an older search response landing after a newer one

  const runSearch = async (text) => {
    const seq = ++loadSeqRef.current;
    setSearching(true);
    try {
      const r = await getAllPatients(0, 8, "patient_id", -1, text);
      if (seq !== loadSeqRef.current) return; // superseded by a newer search — drop this result
      setResults(r?.patients || []);
    } catch {
      if (seq === loadSeqRef.current) setResults([]);
    } finally {
      if (seq === loadSeqRef.current) setSearching(false);
    }
  };

  const [queryText, setQueryText] = useState("");
  const handleSearch = (text) => {
    setQueryText(text);
    if (patient || text.length < 2) { setResults([]); return; }
    runSearch(text);
  };

  const pickPatient = (p) => { setPatient(p); setResults([]); setSearchBoxKey((k) => k + 1); };
  const clearPatient = () => {
    setPatient(null); setResults([]); setBasket([]); setSearchBoxKey((k) => k + 1);
  };

  // A scanner types the whole code then sends Enter. On Enter: if the text matches a known patient ID
  // exactly among what's already on screen, select it at once — no click, no round trip. Otherwise run
  // the same indexed search immediately (the scan may have beaten the debounce), and only fall back to
  // "no match" once that also comes up empty.
  const handleScanEnter = async (e) => {
    if (e.key !== "Enter") return;
    const text = e.target.value.trim();
    if (!text) return;
    const exact = results.find((p) => p.patient_id?.toLowerCase() === text.toLowerCase());
    if (exact) { pickPatient(exact); return; }
    try {
      const r = await getAllPatients(0, 5, "patient_id", -1, text);
      const found = (r?.patients || []).find((p) => p.patient_id?.toLowerCase() === text.toLowerCase()) || (r?.patients || [])[0];
      if (found) pickPatient(found);
      else showGlobalToast({ severity: "warn", summary: "No match", detail: `No patient found for "${text}".`, life: 3000 });
    } catch { /* the debounced search above will show the normal dropdown instead */ }
  };

  // ---- Basket ----
  const [basket, setBasket] = useState([]);
  const [pickStockId, setPickStockId] = useState(null);
  // Packs and loose units are both entered at once (e.g. "1 pack" + "4 tablets" of the same batch in one
  // go) rather than picking a unit and adding twice — a single-unit product (packing 1) only ever uses
  // pickPacks, since it has no loose concept.
  const [pickPacks, setPickPacks] = useState(1);
  const [pickPieces, setPickPieces] = useState(0);

  const pickedStock = stock.find((x) => x._id === pickStockId);
  const pickedPacking = Number(pickedStock?.product?.packing) || 1;
  useEffect(() => { setPickPacks(pickedPacking > 1 ? 0 : 1); setPickPieces(0); }, [pickStockId, pickedPacking]);

  // A handheld scanner types the code then sends Enter — same mechanism as the patient field above.
  // Tries the batch's own barcode/QR label first (points at one exact batch), then the medicine's own
  // barcode (picks whichever batch of it expires soonest, server-side — see scanLookup).
  const [barcodeInput, setBarcodeInput] = useState("");
  const handleBarcodeScan = async (e) => {
    if (e.key !== "Enter") return;
    const code = barcodeInput.trim();
    if (!code) return;
    try {
      const r = await scanBarcode(code);
      if (r?.stock_id) { setPickStockId(r.stock_id); setBarcodeInput(""); }
    } catch (error) {
      showGlobalToast({ severity: "warn", summary: "No match", detail: error?.response?.data?.message || `No medicine or batch found for "${code}".`, life: 3500 });
    }
  };

  // Every batch stays selectable even once it's already in the basket — a batch can be added more than
  // once (e.g. "1 pack" and, separately, "5 loose tablets" of the SAME batch in one visit).
  const stockOptions = useMemo(
    () => stock.map((s) => {
        const packing = Number(s.product?.packing) || 1;
        const detail = packing > 1 ? `${s.totalStock} pack(s) · ${s.totalPacking} ${looseWord(s.product)}(s) left` : `${s.totalStock} left`;
        return { label: `${s.product?.name || "Medicine"} — Batch ${s.batchNumber} (${detail})`, value: s._id };
      }),
    [stock]
  );

  const addToBasket = () => {
    const s = stock.find((x) => x._id === pickStockId);
    if (!s) return;
    const packing = Number(s.product?.packing) || 1;
    const packs = Number(pickPacks) || 0;
    const pieces = packing > 1 ? Number(pickPieces) || 0 : 0;
    if (packs <= 0 && pieces <= 0) return;

    // What this same batch already holds in the basket (any unit) — so "1 pack" + "4 tablets" together
    // is checked against what's really left, not just this new entry alone.
    const alreadyInBasketUnits = basket
      .filter((b) => b.stock_id === s._id)
      .reduce((sum, b) => sum + (b.unit === "piece" ? b.qty : b.qty * b.packing), 0);
    const requestedUnits = packs * packing + pieces;
    if (alreadyInBasketUnits + requestedUnits > s.totalPacking) {
      const remaining = Math.max(s.totalPacking - alreadyInBasketUnits, 0);
      showGlobalToast({ severity: "warn", summary: "Not enough stock", detail: `Only ${remaining} ${looseWord(s.product)}(s) left in batch ${s.batchNumber} after what's already in the basket.`, life: 4000 });
      return;
    }
    const packPrice = hospitalType === "private" ? Number(s.retailPrice) || 0 : 0;
    const pieceUnitPrice = packPrice / packing;

    setBasket((b) => {
      const next = [...b];
      // Same batch AND same unit already sitting in the basket → merge into that row (bump its qty)
      // instead of a duplicate; pack and piece are always separate rows, so "1 pack" and "4 tablets"
      // of one batch, entered together, land as two basket lines in one click.
      const addLine = (qty, unit, unitPrice) => {
        if (qty <= 0) return;
        const idx = next.findIndex((x) => x.stock_id === s._id && x.unit === unit);
        if (idx >= 0) next[idx] = { ...next[idx], qty: next[idx].qty + qty };
        else next.push({
          stock_id: s._id, name: s.product?.name || "Medicine", batchNumber: s.batchNumber,
          qty, unit, unitWord: looseWord(s.product), packing, unitPrice,
        });
      };
      addLine(packs, "pack", packPrice);
      addLine(pieces, "piece", pieceUnitPrice);
      return next;
    });
    setPickStockId(null);
    setPickPacks(packing > 1 ? 0 : 1);
    setPickPieces(0);
  };
  // Removal is by row position, not stock_id — the same batch can occupy two rows (one per unit), and
  // keying by stock_id would delete both when only one was meant to go.
  const removeFromBasket = (index) => setBasket((b) => b.filter((_, i) => i !== index));

  const total = basket.reduce((s, b) => s + b.unitPrice * b.qty, 0);

  // ---- Checkout (private hospital only): discount, a flat service fee, and pay-in-full vs. partial
  // (khata) — mirrors what createDispense computes server-side, so the pharmacist sees the same
  // numbers before confirming that the server will charge after.
  const [discountType, setDiscountType] = useState("none");
  const [discountValue, setDiscountValue] = useState(0);
  const [serviceFee, setServiceFee] = useState(0);
  const [paymentMethod, setPaymentMethod] = useState("cash");
  const [partialPayment, setPartialPayment] = useState(false);
  const [amountPaidInput, setAmountPaidInput] = useState(0);

  const discountAmount =
    discountType === "percent" ? (Math.min(Math.max(discountValue, 0), 100) / 100) * total
    : discountType === "amount" ? Math.min(Math.max(discountValue, 0), total)
    : 0;
  const netAmount = Math.max(total - discountAmount + (Number(serviceFee) || 0), 0);
  const amountPaid = partialPayment ? Math.min(Math.max(Number(amountPaidInput) || 0, 0), netAmount) : netAmount;
  const amountDue = Math.max(netAmount - amountPaid, 0);

  const resetCheckout = () => {
    setDiscountType("none"); setDiscountValue(0); setServiceFee(0);
    setPaymentMethod("cash"); setPartialPayment(false); setAmountPaidInput(0);
  };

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
        ...(hospitalType === "private" ? { discountType, discountValue, serviceFee, paymentMethod, amountPaid } : {}),
      });
      showGlobalToast({ severity: "success", summary: "Dispensed", detail: res?.message || "Medicine dispensed successfully", life: 3000 });
      setBasket([]);
      resetCheckout();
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
            <DebouncedSearch
              key={searchBoxKey}
              onSearch={handleSearch}
              onKeyDown={handleScanEnter}
              autoFocus
              placeholder="Scan receipt QR or type patient ID / name…"
              minWidth="100%"
              delay={300} // faster than the directory list's 700ms — this box doubles as a barcode-scan target
            />
            {results.length > 0 && queryText.trim().length >= 2 && (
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
            {!searching && results.length === 0 && queryText.trim().length >= 2 && (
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
          <div className="mb-3 max-w-sm">
            <label className="flex items-center gap-1.5 text-xs text-gray-500 mb-1">
              <i className="pi pi-qrcode" style={{ fontSize: "0.8rem" }} />
              Scan Barcode
            </label>
            <InputText value={barcodeInput} onChange={(e) => setBarcodeInput(e.target.value)} onKeyDown={handleBarcodeScan}
              placeholder="Scan or type a barcode…" disabled={!patient} className="w-full" />
          </div>
          <div className="flex flex-wrap items-end gap-3">
            <div className="flex-1 min-w-[16rem]">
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
            <div className="w-36">
              <label className="block text-xs text-gray-500 mb-1">{pickedPacking > 1 ? "Pack(s)" : "Quantity"}</label>
              {/* A bare <input> defaults to a ~240px intrinsic width (its `size` attribute), and a flex
                  item won't shrink below that on its own (min-width:auto) — `inputStyle` targets the
                  actual <input> PrimeReact renders inside the wrapper, where `w-full` above can't reach. */}
              <InputNumber value={pickPacks} onValueChange={(e) => setPickPacks(e.value)} min={pickedPacking > 1 ? 0 : 1}
                showButtons buttonLayout="horizontal" incrementButtonIcon="pi pi-plus" decrementButtonIcon="pi pi-minus"
                disabled={!patient} className="w-full qty-spaced-buttons" inputStyle={{ width: "100%", minWidth: 0, textAlign: "center" }} />
            </div>
            {pickedPacking > 1 && (
              <div className="w-40">
                <label className="block text-xs text-gray-500 mb-1">{looseWord(pickedStock?.product)}(s)</label>
                <InputNumber value={pickPieces} onValueChange={(e) => setPickPieces(e.value)} min={0} showButtons
                  buttonLayout="horizontal" incrementButtonIcon="pi pi-plus" decrementButtonIcon="pi pi-minus" disabled={!patient}
                  className="w-full qty-spaced-buttons" inputStyle={{ width: "100%", minWidth: 0, textAlign: "center" }} />
              </div>
            )}
            <Button label="Add" icon="pi pi-plus"
              disabled={!patient || !pickStockId || ((Number(pickPacks) || 0) <= 0 && (Number(pickPieces) || 0) <= 0)}
              onClick={addToBasket} />
          </div>
          {pickedPacking > 1 && (
            <div className="text-xs text-gray-400 mt-2">
              Enter packs and loose {looseWord(pickedStock?.product)}s together — e.g. 1 pack + 4 {looseWord(pickedStock?.product)}s
              in one go. Loose {looseWord(pickedStock?.product)}s are taken out of a pack as needed; the rest stays in stock for the next patient.
            </div>
          )}
        </div>

        <DataTable value={basket} size="small" stripedRows className="border border-gray-100 rounded-lg overflow-hidden"
          emptyMessage={
            <div className="flex flex-col items-center gap-1 py-4 text-gray-400">
              <i className="pi pi-inbox" style={{ fontSize: "1.5rem" }} />
              <span className="text-sm">No medicines added yet.</span>
            </div>
          }>
          <Column field="name" header="Medicine" />
          <Column field="batchNumber" header="Batch" />
          <Column header="Qty" body={(r) => `${r.qty} ${r.unit === "piece" ? `${r.unitWord}(s)` : "pack(s)"}`} />
          {hospitalType === "private" && <Column header="Unit Price" body={(r) => fmtMoney(r.unitPrice)} />}
          {hospitalType === "private" && <Column header="Line Total" body={(r) => fmtMoney(r.unitPrice * r.qty)} />}
          <Column header="" body={(r, col) => <Button icon="pi pi-trash" rounded text severity="danger" size="small" onClick={() => removeFromBasket(col.rowIndex)} />} style={{ width: "3rem" }} />
        </DataTable>

        {hospitalType === "private" && basket.length > 0 && (
          <div className="mt-4 pt-3 border-t border-gray-100">
            <div className="flex flex-wrap items-end gap-3 bg-gray-50 border border-gray-100 rounded-lg p-3 mb-3">
              <div className="w-40">
                <label className="block text-xs text-gray-500 mb-1">Discount</label>
                <Dropdown value={discountType} onChange={(e) => setDiscountType(e.value)} className="w-full"
                  options={[{ label: "None", value: "none" }, { label: "Percent", value: "percent" }, { label: "Flat amount", value: "amount" }]} />
              </div>
              {discountType !== "none" && (
                <div className="w-32">
                  <label className="block text-xs text-gray-500 mb-1">{discountType === "percent" ? "Discount %" : "Discount Rs"}</label>
                  <InputNumber value={discountValue} onValueChange={(e) => setDiscountValue(e.value ?? 0)} min={0}
                    max={discountType === "percent" ? 100 : undefined} inputStyle={{ width: "100%", minWidth: 0 }} className="w-full" />
                </div>
              )}
              <div className="w-32">
                <label className="block text-xs text-gray-500 mb-1">Service Fee</label>
                <InputNumber value={serviceFee} onValueChange={(e) => setServiceFee(e.value ?? 0)} min={0}
                  inputStyle={{ width: "100%", minWidth: 0 }} className="w-full" />
              </div>
              <div className="w-44">
                <label className="block text-xs text-gray-500 mb-1">Payment Method</label>
                <Dropdown value={paymentMethod} onChange={(e) => setPaymentMethod(e.value)} className="w-full"
                  options={[{ label: "Cash", value: "cash" }, { label: "Bank Transfer", value: "bank_transfer" }, { label: "Digital Wallet", value: "digital_wallet" }]} />
              </div>
              <div>
                <label className="block text-xs text-gray-500 mb-1">&nbsp;</label>
                <SelectButton value={partialPayment} onChange={(e) => e.value !== null && setPartialPayment(e.value)}
                  options={[{ label: "Pay in Full", value: false }, { label: "Partial (Khata)", value: true }]} />
              </div>
              {partialPayment && (
                <div className="w-36">
                  <label className="block text-xs text-gray-500 mb-1">Amount Paid Now</label>
                  <InputNumber value={amountPaidInput} onValueChange={(e) => setAmountPaidInput(e.value ?? 0)} min={0} max={netAmount}
                    inputStyle={{ width: "100%", minWidth: 0 }} className="w-full" />
                </div>
              )}
            </div>
            <div className="flex flex-wrap gap-x-6 gap-y-1 text-sm text-gray-500 mb-3">
              <span>Gross: {fmtMoney(total)}</span>
              {discountAmount > 0 && <span>Discount: −{fmtMoney(discountAmount)}</span>}
              {Number(serviceFee) > 0 && <span>Service Fee: +{fmtMoney(serviceFee)}</span>}
              <span className="font-semibold text-gray-700">Net: {fmtMoney(netAmount)}</span>
              {amountDue > 0 && <span className="font-semibold" style={{ color: "#dc2626" }}>Due: {fmtMoney(amountDue)}</span>}
            </div>
          </div>
        )}

        <div className="flex items-center justify-between pt-3 border-t border-gray-100">
          <div>
            {hospitalType === "private" ? (
              <span className="text-lg font-bold">
                {basket.length > 0 ? `Payable: ${fmtMoney(amountPaid)}` : `Total: ${fmtMoney(total)}`}
              </span>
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
