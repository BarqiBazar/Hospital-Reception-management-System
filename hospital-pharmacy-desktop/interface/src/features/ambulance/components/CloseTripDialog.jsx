import { useState, useContext, useEffect, useMemo } from "react";
import { Dialog } from "primereact/dialog";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Message } from "primereact/message";

import { useAmbulance } from "../hooks/useAmbulance";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/** Closes an open trip: the driver/reception enters the return odometer, and the distance is computed. */
export const CloseTripDialog = ({ visible, trip, onHide, onSuccess }) => {
  const [endOdometer, setEndOdometer] = useState(0);
  const [charges, setCharges] = useState(0);
  const [notes, setNotes] = useState("");

  const { closeTrip, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);

  useEffect(() => {
    if (visible && trip) {
      setEndOdometer(trip.startOdometer || 0);
      setCharges(trip.charges || 0);
      setNotes(trip.notes || "");
    }
  }, [visible, trip]);

  const distanceKm = useMemo(() => {
    const d = Number(endOdometer) - Number(trip?.startOdometer || 0);
    return Number.isFinite(d) ? Math.max(0, Math.round(d * 100) / 100) : 0;
  }, [endOdometer, trip]);

  const isFormValid = trip && Number(endOdometer) >= Number(trip.startOdometer);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;
    try {
      const response = await closeTrip(trip._id, { endOdometer: Number(endOdometer), charges: Number(charges) || 0, notes: notes.trim() });
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
      onSuccess?.(response?.trip);
      onHide();
    } catch (error) {
      showGlobalToast({
        severity: "error", summary: "Could not close trip",
        detail: error?.response?.data?.message || "Failed to close the trip", life: 5000,
      });
    }
  };

  if (!trip) return null;

  return (
    <Dialog
      visible={visible} style={{ width: "28rem" }} breakpoints={{ "960px": "90vw" }}
      header={`Close Token #${trip.tokenNumber ?? ""} — ${trip.vehicle?.vehicleNumber || ""}`}
      modal draggable={false} onHide={onHide}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <Message severity="info" className="w-full justify-start"
          text={`Starting odometer was ${trip.startOdometer} km. Driver: ${trip.driver?.name || "—"}.`} />

        <div className="flex flex-col gap-2">
          <label>Return Odometer (km) *</label>
          <InputNumber value={endOdometer} onValueChange={(e) => setEndOdometer(e.value ?? 0)} min={trip.startOdometer} suffix=" km" autoFocus />
          {!isFormValid && (
            <small className="text-red-600">Return reading cannot be less than the starting reading ({trip.startOdometer} km).</small>
          )}
        </div>

        <div className="flex items-center justify-between rounded-lg px-3 py-2" style={{ background: "#eff6ff" }}>
          <span className="text-sm font-semibold text-blue-900">Distance Traveled</span>
          <span className="text-lg font-extrabold text-blue-700">{distanceKm} km</span>
        </div>

        <div className="flex flex-col gap-2">
          <label>Charges Collected (PKR) — optional</label>
          <InputNumber value={charges} onValueChange={(e) => setCharges(e.value ?? 0)} mode="currency" currency="PKR"
            currencyDisplay="code" locale="en-PK" minFractionDigits={0} maxFractionDigits={0} min={0} />
        </div>

        <div className="flex flex-col gap-2">
          <label>Notes</label>
          <InputTextarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label="Close Trip" icon="pi pi-check" loading={isLoading} disabled={!isFormValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
