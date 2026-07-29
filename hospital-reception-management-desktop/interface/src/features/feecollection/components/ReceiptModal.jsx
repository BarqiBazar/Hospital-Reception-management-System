import { useRef, useContext } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { printElement, printEscpos, escposLayout } from "@/utils/printReceipt";
import { escposForTransaction } from "../escposSlips";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { OutDoorTicket } from "./OutDoorTicket";
import { PatientHistorySheet } from "./PatientHistorySheet";
import { LabTicket } from "./LabTicket";

/**
 * Print module — compact. One official slip (Patient History Sheet for Emergency, else Out-Door Patient
 * Ticket) with a slim action row: Print · Done · New. Small buttons, fast to work with.
 */
export const ReceiptModal = ({ visible, transaction, title = "Recorded", onClose, onNew, onDone, doneBusy }) => {
  const viewRef = useRef(null);
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext) || {};

  const code = transaction?.category?.code;
  const isEmergency = code === "emergency";
  const isLaboratory = code === "laboratory";
  const Slip = isEmergency ? PatientHistorySheet : isLaboratory ? LabTicket : OutDoorTicket;
  const docLabel = isEmergency ? "Patient History Sheet" : isLaboratory ? "Laboratory Receipt" : "Out-Door Patient Ticket";
  // Raw ESC/POS first — the receipt printer runs on the Generic / Text Only driver, which cannot
  // render the HTML slip (no QR, no boxes, no cut). Falls back to the HTML page for a desk whose
  // printer has a proper graphical driver, or when no printer is selected.
  const printSlip = async () => {
    try {
      if (await printEscpos(escposForTransaction(transaction, settings, await escposLayout()))) return;
    } catch (e) {
      // Do NOT fail quietly here. A thrown composer used to fall through to the HTML page, which the
      // Generic / Text Only driver mangles — so the desk saw a broken slip and no explanation.
      console.error("ESC/POS compose failed:", e);
      showGlobalToast?.({
        severity: "warn", summary: "Thermal print unavailable",
        detail: "Fell back to page printing — the slip may not format correctly.", life: 5000,
      });
    }
    printElement(viewRef.current, docLabel);
  };

  // Every slip is now an 80mm thermal receipt — one narrow sheet for all of them, sized like the roll
  // so what is on screen is what comes out of the printer.
  const sheetStyle = {
    background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6,
    padding: "16px 14px", width: "100%", maxWidth: 340,
  };

  if (!transaction) return null;

  return (
    <Dialog
      visible={visible}
      onHide={onClose}
      modal
      maximizable
      draggable={false}
      style={{ width: "56rem", maxWidth: "96vw" }}
      breakpoints={{ "1100px": "94vw" }}
      contentStyle={{ padding: "0.6rem 0.9rem 0.9rem" }}
      header={<span className="flex items-center gap-2 text-base" style={{ color: "#16a34a" }}><i className="pi pi-check-circle" /> {title}</span>}
    >
      {/* Slim action row */}
      <div className="flex items-center gap-2 mb-2.5 flex-wrap">
        <Button label={isEmergency ? "Print Sheet" : isLaboratory ? "Print Receipt" : "Print Ticket"} icon="pi pi-print" size="small" onClick={printSlip} autoFocus />
        {onDone && <Button label="Done" icon="pi pi-check" size="small" severity="success" loading={doneBusy} onClick={onDone} />}
        {onNew && <Button label="New" icon="pi pi-plus" size="small" severity="secondary" text onClick={onNew} />}
        <span className="ml-auto text-xs text-gray-400 truncate">{docLabel} · {transaction.receiptNumber || transaction.orderNumber}</span>
      </div>

      {/* Preview */}
      <div className="print-backdrop rounded-lg" style={{ background: "#eef2f6", padding: 14, maxHeight: "74vh", overflow: "auto" }}>
        <div id="recipt-content" className="flex justify-center">
          <div className="doc-sheet" ref={viewRef} style={sheetStyle}>
            <Slip transaction={transaction} />
          </div>
        </div>
      </div>
    </Dialog>
  );
};
