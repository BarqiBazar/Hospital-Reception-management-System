import { useState, useEffect, useContext, useRef } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { SelectButton } from "primereact/selectbutton";
import { ConfirmDialog, confirmDialog } from "primereact/confirmdialog";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";

import { ListToolbar } from "@/components/ListToolbar";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useAmbulance } from "../hooks/useAmbulance";
import { IssueTripDialog } from "./IssueTripDialog";
import { CloseTripDialog } from "./CloseTripDialog";
import { AmbulanceSlipDialog } from "./AmbulanceSlipDialog";

const STATUS_FILTERS = [
  { label: "Open", value: "out" },
  { label: "Closed", value: "closed" },
  { label: "Cancelled", value: "cancelled" },
  { label: "All", value: "" },
];
const STATUS_SEVERITY = { out: "warning", closed: "success", cancelled: "danger" };

const fmtDateTime = (iso) => (iso ? new Date(iso).toLocaleString("en-PK", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) : "—");

export const TripsTable = ({ canIssue, canClose, refreshKey }) => {
  const [trips, setTrips] = useState([]);
  const [total, setTotal] = useState(0);
  const [first, setFirst] = useState(0);
  const [rows, setRows] = useState(10);
  const [filter, setFilter] = useState("");
  const [status, setStatus] = useState("out");
  const [issuing, setIssuing] = useState(false);
  const [closing, setClosing] = useState(null);
  const [printingToken, setPrintingToken] = useState(null);
  const [printingClose, setPrintingClose] = useState(null);
  const [scanning, setScanning] = useState(false);
  const [scanValue, setScanValue] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const scanRef = useRef(null);

  const { getTrips, getTripById, cancelTrip, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const load = async (page = first / rows, rowsPerPage = rows) => {
    try {
      const response = await getTrips({ page, rows: rowsPerPage, sortField: "startTime", sortOrder: -1, filter, status });
      setTrips(response?.trips || []);
      setTotal(response?.totalTrips || 0);
    } catch (error) {
      setTrips([]);
      setTotal(0);
      showGlobalToast({ severity: "error", summary: "Error", detail: "Failed to load trips" });
    }
  };

  useEffect(() => { setFirst(0); load(0, rows); }, [rows, filter, status, refreshKey]);

  const onPageChange = (e) => { setFirst(e.first); setRows(e.rows); load(e.first / e.rows, e.rows); };

  const handleCancel = (trip) => {
    confirmDialog({
      message: `Cancel token #${trip.tokenNumber}? The ambulance and driver will become available again.`,
      header: "Cancel Trip",
      icon: "pi pi-exclamation-triangle",
      accept: async () => {
        try {
          const response = await cancelTrip(trip._id);
          showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
          load();
        } catch (error) {
          showGlobalToast({ severity: "error", summary: "Error", detail: error?.response?.data?.message, life: 4000 });
        }
      },
    });
  };

  // Scanning the QR a token printed (or typing the token # by hand, the same thing a scanner "types"
  // into this box) finds the matching OPEN trip and jumps straight to closing it — no searching the
  // list first. The QR encodes the trip's own doc id for an exact match; typed input falls back to a
  // token-number search since a desk without a scanner only has that to go on.
  const openScan = () => { setScanValue(""); setScanning(true); };
  const handleScanSubmit = async () => {
    const value = scanValue.trim();
    if (!value) return;
    setScanBusy(true);
    try {
      let trip = null;
      if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(value)) {
        try { trip = (await getTripById(value))?.trip || null; } catch { /* fall through to search */ }
      }
      if (!trip) {
        const res = await getTrips({ filter: value, status: "out", rows: 50 });
        trip = (res?.trips || []).find((t) => `${t.tokenNumber}` === value) || null;
      }
      if (!trip) {
        showGlobalToast({ severity: "warn", summary: "Not found", detail: "No open trip matches that code.", life: 4000 });
        return;
      }
      if (trip.status !== "out") {
        showGlobalToast({ severity: "warn", summary: "Already closed", detail: `Token #${trip.tokenNumber} is not open.`, life: 4000 });
        return;
      }
      setScanning(false);
      setClosing(trip);
    } catch (error) {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not look up that token.", life: 4000 });
    } finally {
      setScanBusy(false);
    }
  };

  const header = (
    <div className="flex flex-col gap-3">
      <ListToolbar
        title="Ambulance Trips" count={total} countLabel="Trips"
        onSearch={setFilter} searchPlaceholder="Search by token #, patient, caller, vehicle or driver"
        canCreate={canIssue} onNew={() => setIssuing(true)} newLabel="Issue Token"
        extra={canClose && (
          <Button label="Scan to Close" icon="pi pi-qrcode" severity="secondary" outlined onClick={openScan} />
        )}
      />
      <SelectButton value={status} options={STATUS_FILTERS} onChange={(e) => e.value !== null && setStatus(e.value)} />
    </div>
  );

  const statusBody = (row) => <Tag value={(row.status || "").toUpperCase()} severity={STATUS_SEVERITY[row.status] || "info"} />;

  const actionBody = (row) => (
    <div className="flex items-center gap-2">
      {row.status === "out" ? (
        <>
          {canClose && <Button label="Close" icon="pi pi-check" size="small" onClick={() => setClosing(row)} />}
          {canClose && <Button icon="pi pi-times" severity="danger" outlined size="small" tooltip="Cancel token"
            tooltipOptions={{ position: "bottom" }} onClick={() => handleCancel(row)} />}
          <Button icon="pi pi-print" outlined size="small" tooltip="Reprint token"
            tooltipOptions={{ position: "bottom" }} onClick={() => setPrintingToken(row)} />
        </>
      ) : (
        <>
          <span className="text-gray-400 text-sm">{row.distanceKm != null ? `${row.distanceKm} km` : "—"}</span>
          {row.status === "closed" && (
            <Button icon="pi pi-print" outlined size="small" tooltip="Reprint receipt"
              tooltipOptions={{ position: "bottom" }} onClick={() => setPrintingClose(row)} />
          )}
        </>
      )}
    </div>
  );

  return (
    <>
      <div className="card">
        <DataTable
          value={trips} lazy paginator rows={rows} totalRecords={total} first={first}
          showGridlines rowsPerPageOptions={[10, 25, 50]} loading={isLoading}
          header={header} emptyMessage="No trips found."
          onPage={onPageChange}
        >
          <Column field="tokenNumber" header="Token #" style={{ width: 90 }} />
          <Column header="Vehicle" body={(r) => r.vehicle?.vehicleNumber || "—"} />
          <Column header="Driver" body={(r) => r.driver?.name || "—"} />
          <Column header="Patient / Caller" body={(r) => {
            const isDrop = r.direction === "dropoff";
            const place = isDrop
              ? (r.destinationLocation?.unionCouncil
                  ? `${r.destinationLocation.village ? `${r.destinationLocation.village}, ` : ""}${r.destinationLocation.unionCouncil}`
                  : r.destination || "")
              : (r.location?.unionCouncil
                  ? `${r.location.village ? `${r.location.village}, ` : ""}${r.location.unionCouncil}`
                  : r.pickupLocation || "");
            return (
              <div>
                <div>{r.patientName || r.callerName || "—"}</div>
                {place && <div className="text-xs text-gray-400">{isDrop ? "Drop: " : "From: "}{place}</div>}
              </div>
            );
          }} />
          <Column header="Purpose" body={(r) => (
            <div>
              <div>{r.purpose || "—"}</div>
              <Tag value={r.direction === "dropoff" ? "DROP OFF" : "PICK UP"} severity={r.direction === "dropoff" ? "info" : "secondary"}
                className="text-[10px] mt-1" />
            </div>
          )} />
          <Column header="Departed" body={(r) => fmtDateTime(r.startTime)} />
          <Column header="Returned" body={(r) => fmtDateTime(r.endTime)} />
          <Column header="Distance" body={(r) => (r.distanceKm != null ? `${r.distanceKm} km` : "—")} />
          <Column header="Status" body={statusBody} />
          <Column header="Action" body={actionBody} style={{ width: 150 }} />
        </DataTable>
      </div>

      <IssueTripDialog visible={issuing} onHide={() => setIssuing(false)}
        onSuccess={(trip) => { load(); if (trip) setPrintingToken(trip); }} />
      <CloseTripDialog visible={!!closing} trip={closing} onHide={() => setClosing(null)}
        onSuccess={(trip) => { load(); if (trip) setPrintingClose(trip); }} />
      <AmbulanceSlipDialog visible={!!printingToken} trip={printingToken} kind="token" onHide={() => setPrintingToken(null)} />
      <AmbulanceSlipDialog visible={!!printingClose} trip={printingClose} kind="close" onHide={() => setPrintingClose(null)} />

      <Dialog visible={scanning} onHide={() => setScanning(false)} modal draggable={false}
        style={{ width: "24rem" }} header="Scan to Close">
        <div className="flex flex-col gap-3 pt-2">
          <small className="text-gray-500">
            Scan the QR on the ambulance token, or type its token number, then press Enter.
          </small>
          <InputText ref={scanRef} autoFocus value={scanValue} onChange={(e) => setScanValue(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter") handleScanSubmit(); }}
            placeholder="Scan QR or enter token #" disabled={scanBusy} />
          <div className="flex gap-2 justify-end">
            <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={() => setScanning(false)} />
            <Button type="button" label="Find Trip" icon="pi pi-search" size="small" loading={scanBusy} onClick={handleScanSubmit} />
          </div>
        </div>
      </Dialog>

      <ConfirmDialog />
    </>
  );
};
