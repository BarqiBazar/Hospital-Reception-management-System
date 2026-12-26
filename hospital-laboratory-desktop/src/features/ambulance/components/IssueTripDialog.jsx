import { useState, useContext, useEffect, useMemo } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Message } from "primereact/message";
import { SelectButton } from "primereact/selectbutton";

import { useAmbulance } from "../hooks/useAmbulance";
import { LocationCascade } from "@/features/locations/components/LocationCascade";
import { useSettings } from "@/hooks/useSettings";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const PURPOSE_OPTIONS = [
  { label: "Emergency", value: "Emergency" },
  { label: "Referral to another hospital", value: "Referral" },
  { label: "Inter-ward transfer", value: "Transfer" },
  { label: "Other", value: "Other" },
];

const PICK_OR_TYPE_OPTIONS = [
  { label: "Pick from list", value: "list" },
  { label: "Type manually", value: "text" },
];

const DIRECTION_OPTIONS = [
  { label: "Pick Up Patient", value: "pick" },
  { label: "Drop Off Patient", value: "drop" },
];

/**
 * A place (pickup or destination) that can either be picked from the configured District/Tehsil/
 * Union Council/Village list, or typed freely — for a spot not in that list (a named chowk, or a
 * hospital outside this system). Both ways are optional; switching clears the mode left behind so
 * a stale value from the other mode is never silently submitted alongside the active one.
 */
const PlaceField = ({ label, helperText, mode, onModeChange, textValue, onTextChange, textPlaceholder, locationValue, onLocationChange }) => (
  <div className="border-t pt-3">
    <div className="flex items-center justify-between gap-3 mb-2 flex-wrap">
      <div>
        <label>{label}</label>
        {helperText && <small className="text-gray-500 block -mt-1">{helperText}</small>}
      </div>
      <SelectButton value={mode} options={PICK_OR_TYPE_OPTIONS} onChange={(e) => e.value && onModeChange(e.value)}
        pt={{ button: { className: "py-1 px-2.5 text-xs" } }} />
    </div>
    {mode === "list" ? (
      <LocationCascade value={locationValue} onChange={onLocationChange} />
    ) : (
      <InputText value={textValue} onChange={(e) => onTextChange(e.target.value)} placeholder={textPlaceholder} className="w-full" />
    )}
  </div>
);

/**
 * Issues a new ambulance token: picks an available ambulance + driver, records the starting
 * odometer and who/where it is going for. Mirrors the paper token a reception desk fills out before
 * the ambulance leaves.
 */
export const IssueTripDialog = ({ visible, onHide, onSuccess }) => {
  const [vehicles, setVehicles] = useState([]);
  const [drivers, setDrivers] = useState([]);
  const [vehicleId, setVehicleId] = useState(null);
  const [driverId, setDriverId] = useState(null);
  const [startOdometer, setStartOdometer] = useState(0);
  const [purpose, setPurpose] = useState("Emergency");
  // Which end of the trip the desk actually fills in: "pick" = coming from somewhere into the
  // hospital (the other end, the destination, is this hospital — filled in behind the scenes);
  // "drop" = going from the hospital out to somewhere (the pickup end is this hospital). Showing
  // only the one field that matters, instead of both at once, is what makes this simple to fill in.
  const [tripDirection, setTripDirection] = useState("pick");
  const [pickupMode, setPickupMode] = useState("list");
  const [location, setLocation] = useState(null);
  const [pickupText, setPickupText] = useState("");
  const [destinationMode, setDestinationMode] = useState("list");
  const [destination, setDestination] = useState("");
  const [destinationLocation, setDestinationLocation] = useState(null);
  const [patientName, setPatientName] = useState("");
  const [callerName, setCallerName] = useState("");
  const [callerPhone, setCallerPhone] = useState("");
  const [callerRelation, setCallerRelation] = useState("");
  const [notes, setNotes] = useState("");

  const { getVehicles, getDrivers, issueTrip, isLoading } = useAmbulance();
  const { settings } = useSettings();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const reset = () => {
    setVehicleId(null); setDriverId(null); setStartOdometer(0); setPurpose("Emergency");
    setTripDirection("pick");
    setPickupMode("list"); setLocation(null); setPickupText("");
    setDestinationMode("list"); setDestination(""); setDestinationLocation(null);
    setPatientName(""); setCallerName("");
    setCallerPhone(""); setCallerRelation(""); setNotes("");
  };

  const switchPickupMode = (mode) => {
    setPickupMode(mode);
    if (mode === "list") setPickupText(""); else setLocation(null);
  };

  const switchDestinationMode = (mode) => {
    setDestinationMode(mode);
    if (mode === "list") setDestination(""); else setDestinationLocation(null);
  };

  useEffect(() => {
    if (!visible) return;
    reset();
    (async () => {
      const [v, d] = await Promise.all([
        getVehicles({ availableOnly: "true", rows: 100 }),
        getDrivers({ availableOnly: "true", rows: 100 }),
      ]);
      setVehicles(v?.vehicles || []);
      setDrivers(d?.drivers || []);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [visible]);

  const vehicleOptions = useMemo(
    () => vehicles.map((v) => ({ label: `${v.vehicleNumber}${v.model ? " — " + v.model : ""}`, value: v._id })),
    [vehicles]
  );
  const driverOptions = useMemo(
    () => drivers.map((d) => ({ label: `${d.name}${d.phone ? " — " + d.phone : ""}`, value: d._id })),
    [drivers]
  );

  const selectedVehicle = vehicles.find((v) => v._id === vehicleId);

  const onVehicleChange = (id) => {
    setVehicleId(id);
    const v = vehicles.find((x) => x._id === id);
    setStartOdometer(v?.currentOdometer || 0);
  };

  const isFormValid =
    vehicleId && driverId && purpose.trim() && (patientName.trim() || callerName.trim()) &&
    Number(startOdometer) >= 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;
    try {
      const isPick = tripDirection === "pick";
      // The side of the trip the desk didn't fill in is this hospital — recorded explicitly (not
      // just left blank) so a printed token or report always shows where the hospital end was.
      const hospitalName = settings?.clinicName || "";
      const response = await issueTrip({
        vehicleId, driverId, startOdometer: Number(startOdometer), purpose,
        direction: isPick ? "pickup" : "dropoff",
        location: isPick && pickupMode === "list" ? location : null,
        pickupLocation: isPick ? (pickupMode === "text" ? pickupText.trim() : "") : hospitalName,
        destination: !isPick ? (destinationMode === "text" ? destination.trim() : "") : hospitalName,
        destinationLocation: !isPick && destinationMode === "list" ? destinationLocation : null,
        patientName: patientName.trim(), callerName: callerName.trim(),
        callerPhone: callerPhone.trim(), callerRelation: callerRelation.trim(), notes: notes.trim(),
      });
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
      onSuccess?.(response?.trip);
      onHide();
    } catch (error) {
      showGlobalToast({
        severity: "error", summary: "Could not issue token",
        detail: error?.response?.data?.message || "Failed to issue ambulance token", life: 5000,
      });
    }
  };

  return (
    <Dialog
      visible={visible} style={{ width: "40rem" }} breakpoints={{ "960px": "90vw" }}
      header="Issue Ambulance Token" modal draggable={false} onHide={onHide}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-sm font-semibold text-gray-700">This trip is:</span>
          <SelectButton value={tripDirection} options={DIRECTION_OPTIONS} allowEmpty={false}
            onChange={(e) => e.value && setTripDirection(e.value)} />
        </div>

        {!vehicleOptions.length && (
          <Message severity="warn" className="w-full justify-start" text="No ambulance is currently available — all are either out on a trip, under maintenance or inactive." />
        )}
        {!driverOptions.length && (
          <Message severity="warn" className="w-full justify-start" text="No driver is currently available." />
        )}

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label>Ambulance *</label>
            <Dropdown value={vehicleId} options={vehicleOptions} onChange={(e) => onVehicleChange(e.value)}
              placeholder="Select an available ambulance" filter />
          </div>
          <div className="flex flex-col gap-2">
            <label>Driver *</label>
            <Dropdown value={driverId} options={driverOptions} onChange={(e) => setDriverId(e.value)}
              placeholder="Select an available driver" filter />
          </div>
          <div className="flex flex-col gap-2">
            <label>Starting Odometer (km) *</label>
            <InputNumber value={startOdometer} onValueChange={(e) => setStartOdometer(e.value ?? 0)} min={0} suffix=" km" />
            {selectedVehicle && (
              <small className="text-gray-500">Last recorded: {selectedVehicle.currentOdometer || 0} km</small>
            )}
          </div>
          <div className="flex flex-col gap-2">
            <label>Purpose *</label>
            <Dropdown value={purpose} options={PURPOSE_OPTIONS} onChange={(e) => setPurpose(e.value)} editable />
          </div>
        </div>

        {tripDirection === "pick" ? (
          <PlaceField
            label="Picking up from — optional"
            helperText="Where the ambulance is picking the patient up from. Leave blank if already at the hospital."
            mode={pickupMode} onModeChange={switchPickupMode}
            textValue={pickupText} onTextChange={setPickupText} textPlaceholder="e.g. Chowk Bazar, Bagh"
            locationValue={location} onLocationChange={setLocation}
          />
        ) : (
          <PlaceField
            label="Dropping off at — optional"
            helperText="Where the ambulance is taking the patient."
            mode={destinationMode} onModeChange={switchDestinationMode}
            textValue={destination} onTextChange={setDestination} textPlaceholder="e.g. DHQ Bagh / THQ Haveli"
            locationValue={destinationLocation} onLocationChange={setDestinationLocation}
          />
        )}

        <div className="border-t pt-3">
          <div className="text-sm font-semibold text-gray-600 mb-2">Patient / Caller Details</div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="flex flex-col gap-2">
              <label>Patient Name</label>
              <InputText value={patientName} onChange={(e) => setPatientName(e.target.value)} placeholder="If known" />
            </div>
            <div className="flex flex-col gap-2">
              <label>Caller Name</label>
              <InputText value={callerName} onChange={(e) => setCallerName(e.target.value)} placeholder="Who requested the ambulance" />
            </div>
            <div className="flex flex-col gap-2">
              <label>Caller Phone</label>
              <InputText value={callerPhone} onChange={(e) => setCallerPhone(e.target.value)} placeholder="03xx-xxxxxxx" />
            </div>
            <div className="flex flex-col gap-2">
              <label>Relation to Patient</label>
              <InputText value={callerRelation} onChange={(e) => setCallerRelation(e.target.value)} placeholder="e.g. Son, Attendant" />
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2">
          <label>Notes</label>
          <InputTextarea rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
        </div>

        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label="Issue Token" icon="pi pi-send" loading={isLoading} disabled={!isFormValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
