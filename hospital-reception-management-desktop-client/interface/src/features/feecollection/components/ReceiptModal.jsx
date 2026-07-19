import { useState, useRef, useEffect } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { printElement } from "@/utils/printReceipt";
import { FeeReceipt } from "./FeeReceipt";
import { PrescriptionSlip } from "./PrescriptionSlip";

// Invoice first (the fee/payment record — opened by default), Prescription Slip second.
const DOC_OPTIONS = [
  { label: "Invoice", value: "receipt", icon: "pi pi-receipt", sub: "Fee / payment" },
  { label: "Prescription Slip", value: "slip", icon: "pi pi-file-edit", sub: "Doctor's pad" },
];

/**
 * Print module (modal) shown after a collection. Simple split: an actions box on one side and the
 * document preview on the other. Switch between the Invoice and the Prescription Slip, print either or
 * both, then mark the collection Received on Done.
 */
export const ReceiptModal = ({ visible, transaction, title = "Recorded", onClose, onNew, onDone, doneBusy }) => {
  const [doc, setDoc] = useState("receipt");
  const viewRef = useRef(null);
  const bothRef = useRef(null);

  useEffect(() => { if (visible) setDoc("receipt"); }, [visible]);

  const printCurrent = () => printElement(viewRef.current, doc === "slip" ? "Prescription Slip" : "Invoice");
  const printBoth = () => printElement(bothRef.current, "Documents");

  if (!transaction) return null;

  return (
    <Dialog
      visible={visible}
      onHide={onClose}
      modal
      maximizable
      draggable={false}
      style={{ width: "90rem", maxWidth: "98vw" }}
      breakpoints={{ "1400px": "96vw" }}
      contentStyle={{ paddingTop: "1rem" }}
      header={<span className="flex items-center gap-2" style={{ color: "#16a34a" }}><i className="pi pi-check-circle" /> {title}</span>}
    >
      <div className="flex flex-col md:flex-row gap-5">
        {/* ===== LEFT — actions box ===== */}
        <div className="w-full md:w-60 shrink-0 space-y-4">
          <div>
            <div className="text-xs font-semibold uppercase tracking-wider text-gray-400 mb-2">Document</div>
            <div className="flex flex-col gap-2">
              {DOC_OPTIONS.map((o) => {
                const active = doc === o.value;
                return (
                  <button key={o.value} type="button" onClick={() => setDoc(o.value)}
                    className="flex items-center gap-3 px-3 py-2.5 rounded-lg border text-left transition-colors"
                    style={{ background: active ? "#eff6ff" : "#fff", borderColor: active ? "#bfdbfe" : "#e2e8f0" }}>
                    <span className="flex items-center justify-center h-8 w-8 rounded-lg shrink-0"
                      style={{ background: active ? "#2563eb" : "#f1f5f9", color: active ? "#fff" : "#64748b" }}>
                      <i className={o.icon} />
                    </span>
                    <span className="min-w-0">
                      <span className="block text-sm font-semibold" style={{ color: active ? "#1e40af" : "#334155" }}>{o.label}</span>
                      <span className="block text-[11px] text-gray-400">{o.sub}</span>
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          <div className="border-t pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-2">Step 1 · Print</div>
            <div className="flex flex-col gap-2">
              <Button label={`Print ${doc === "slip" ? "Slip" : "Invoice"}`} icon="pi pi-print" className="w-full" size="large" onClick={printCurrent} />
              <Button label="Print Both" icon="pi pi-clone" className="w-full" severity="secondary" outlined onClick={printBoth} />
            </div>
          </div>

          <div className="border-t pt-3">
            <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-2">Step 2 · Finish</div>
            <Button label="Done — Received" icon="pi pi-check" className="w-full" size="large" severity="success" loading={doneBusy} onClick={onDone} />
            <div className="text-[11px] text-gray-400 text-center mt-2 flex items-center justify-center gap-1">
              <i className="pi pi-info-circle" /> Marks the collection as received &amp; handed over.
            </div>
            {onNew && <Button label="New Collection" icon="pi pi-plus" className="w-full mt-2" severity="secondary" text onClick={onNew} />}
          </div>
        </div>

        {/* ===== RIGHT — document preview (centered paper on a soft backdrop) ===== */}
        <div className="flex-1 min-w-0 print-backdrop rounded-xl" style={{ maxHeight: "80vh", overflow: "auto", background: "#f1f5f9", padding: "18px" }}>
          <div id="recipt-content" className="flex justify-center">
            <div key={doc} className="hms-swap doc-sheet" ref={viewRef}
              style={{ background: "#fff", boxShadow: "0 6px 24px rgba(15,23,42,0.12)", borderRadius: 6, padding: "24px 28px", width: "100%", maxWidth: doc === "slip" ? 760 : 460 }}>
              {doc === "receipt" ? <FeeReceipt transaction={transaction} /> : <PrescriptionSlip transaction={transaction} />}
            </div>
          </div>
        </div>
      </div>

      {/* Hidden source for "Print Both" */}
      <div style={{ display: "none" }}>
        <div ref={bothRef}>
          <div className="page-break-after"><div className="doc-sheet"><FeeReceipt transaction={transaction} /></div></div>
          <div className="doc-sheet"><PrescriptionSlip transaction={transaction} /></div>
        </div>
      </div>
    </Dialog>
  );
};
