import { useState, useContext, useEffect } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { useAmbulance } from "../hooks/useAmbulance";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const STATUS_OPTIONS = [
  { label: "Available", value: "available" },
  { label: "Under Maintenance", value: "maintenance" },
  { label: "Inactive", value: "inactive" },
];

/** Add/Edit ambulance dialog. `vehicle` present = edit mode. */
export const VehicleFormDialog = ({ visible, vehicle, onHide, onSuccess }) => {
  const [vehicleNumber, setVehicleNumber] = useState("");
  const [model, setModel] = useState("");
  const [capacity, setCapacity] = useState(0);
  const [status, setStatus] = useState("available");
  const [currentOdometer, setCurrentOdometer] = useState(0);
  const [notes, setNotes] = useState("");

  const { createVehicle, updateVehicle, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const isEdit = !!vehicle?._id;

  useEffect(() => {
    if (visible) {
      setVehicleNumber(vehicle?.vehicleNumber || "");
      setModel(vehicle?.model || "");
      setCapacity(vehicle?.capacity ?? 0);
      setStatus(vehicle?.status || "available");
      setCurrentOdometer(vehicle?.currentOdometer ?? 0);
      setNotes(vehicle?.notes || "");
    }
  }, [visible, vehicle]);

  const isFormValid = vehicleNumber.trim().length > 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;
    const payload = {
      vehicleNumber: vehicleNumber.trim(),
      model: model.trim(),
      capacity: Number(capacity) || 0,
      status,
      currentOdometer: Number(currentOdometer) || 0,
      notes: notes.trim(),
    };
    try {
      const response = isEdit
        ? await updateVehicle(vehicle._id, payload)
        : await createVehicle(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({
        severity: "error", summary: "Error",
        detail: error?.response?.data?.message || "Failed to save ambulance", life: 4000,
      });
    }
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "32rem" }}
      breakpoints={{ "960px": "90vw" }}
      header={isEdit ? "Edit Ambulance" : "Add Ambulance"}
      modal
      draggable={false}
      onHide={onHide}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="vehicleNumber">Vehicle Number *</label>
            <InputText id="vehicleNumber" placeholder="e.g. AJK-101" value={vehicleNumber}
              onChange={(e) => setVehicleNumber(e.target.value)} required autoFocus />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="model">Model</label>
            <InputText id="model" placeholder="e.g. Toyota Hiace" value={model}
              onChange={(e) => setModel(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="capacity">Capacity (patients)</label>
            <InputNumber id="capacity" value={capacity} onValueChange={(e) => setCapacity(e.value ?? 0)} min={0} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="status">Status</label>
            <Dropdown id="status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.value)} />
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <label htmlFor="odometer">Current Odometer (km)</label>
            <InputNumber id="odometer" value={currentOdometer} onValueChange={(e) => setCurrentOdometer(e.value ?? 0)}
              min={0} suffix=" km" />
            <small className="text-gray-500">The next trip's starting reading cannot be lower than this.</small>
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <label htmlFor="notes">Notes</label>
            <InputTextarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label={isEdit ? "Save Changes" : "Add Ambulance"} icon={isEdit ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading} disabled={!isFormValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
