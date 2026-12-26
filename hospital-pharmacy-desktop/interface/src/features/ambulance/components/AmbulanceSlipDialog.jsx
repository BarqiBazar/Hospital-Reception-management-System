import { useEffect, useRef } from "react";
import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";
import { printElement } from "@/utils/printReceipt";
import { AmbulanceTokenSlip } from "./AmbulanceTokenSlip";
import { AmbulanceCloseSlip } from "./AmbulanceCloseSlip";

/**
 * Preview + print dialog for the two ambulance slips — the dispatch token (printed on departure) and
 * the trip receipt (printed on return). Opens automatically right after each action succeeds and prints
 * itself immediately — issuing/closing and printing are one step, not two — while still showing the
 * preview and a Print button for a reprint without closing and reopening the dialog.
 */
export const AmbulanceSlipDialog = ({ visible, trip, kind = "token", onHide }) => {
  const viewRef = useRef(null);
  const printedRef = useRef(false);

  const isToken = kind === "token";
  const docLabel = trip ? (isToken ? `Token #${trip.tokenNumber ?? ""}` : `Receipt — Token #${trip.tokenNumber ?? ""}`) : "";

  useEffect(() => {
    if (!visible) {
      printedRef.current = false;
      return;
    }
    if (printedRef.current || !trip) return;
    printedRef.current = true;
    // Wait a frame so the slip is actually painted before we hand its innerHTML to the print window.
    const id = requestAnimationFrame(() => {
      if (viewRef.current) printElement(viewRef.current, docLabel);
    });
    return () => cancelAnimationFrame(id);
  }, [visible, trip, docLabel]);

  if (!trip) return null;
  const title = isToken ? "Ambulance Token Issued" : "Trip Closed";

  return (
    <Dialog
      visible={visible} onHide={onHide} modal draggable={false}
      style={{ width: "26rem" }} breakpoints={{ "600px": "92vw" }}
      header={<span className="flex items-center gap-2 text-base" style={{ color: "#16a34a" }}>
        <i className="pi pi-check-circle" /> {title}
      </span>}
    >
      <div className="flex items-center gap-2 mb-2.5 flex-wrap">
        <Button label="Print Again" icon="pi pi-print" size="small" onClick={() => printElement(viewRef.current, docLabel)} autoFocus />
        <Button label="Close" icon="pi pi-times" severity="secondary" outlined size="small" onClick={onHide} />
        <span className="ml-auto text-xs text-gray-400 truncate">{docLabel}</span>
      </div>

      <div className="rounded-lg" style={{ background: "#eef2f6", padding: 14, maxHeight: "65vh", overflow: "auto" }}>
        <div className="flex justify-center">
          <div style={{ background: "#fff", boxShadow: "0 4px 18px rgba(15,23,42,0.12)", borderRadius: 6, padding: "16px 14px", width: "100%", maxWidth: 320 }}>
            <div ref={viewRef}>
              {isToken ? <AmbulanceTokenSlip trip={trip} /> : <AmbulanceCloseSlip trip={trip} />}
            </div>
          </div>
        </div>
      </div>
    </Dialog>
  );
};
