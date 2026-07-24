import { useRef } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { printElement } from "@/utils/printReceipt";
import { OutDoorTicket } from "./OutDoorTicket";
import { PatientHistorySheet } from "./PatientHistorySheet";
import { LabTicket } from "./LabTicket";

/**
 * Print module — compact. One official slip (Patient History Sheet for Emergency, else Out-Door Patient
 * Ticket) with a slim action row: Print · Done · New. Small buttons, fast to work with.
 */
export const ReceiptModal = ({ visible, transaction, title = "Recorded", onClose, onNew, onDone, doneBusy }) => {
  const viewRef = useRef(null);

  const code = transaction?.category?.code;
  const isEmergency = code === "emergency";
  const isLaboratory = code === "laboratory";
  const Slip = isEmergency ? PatientHistorySheet : isLaboratory ? LabTicket : OutDoorTicket;
  const docLabel = isEmergency ? "Patient History Sheet" : isLaboratory ? "Laboratory Receipt" : "Out-Door Patient Ticket";
  const printSlip = () => printElement(viewRef.current, docLabel);

  // The Lab printout is a narrow thermal RECEIPT, not the A4 government slip — use a receipt-sized sheet.
  const sheetStyle = isLaboratory
    ? { background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6, padding: "20px 22px", width: "100%", maxWidth: 380 }
    : { background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6, padding: "22px 28px", width: "100%", maxWidth: 660, aspectRatio: "210 / 297", display: "flex", flexDirection: "column" };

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
