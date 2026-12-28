import { useState, useContext, useEffect } from "react";
import { Dialog } from "primereact/dialog";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { useAmbulance } from "../hooks/useAmbulance";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Inactive", value: "inactive" },
];

/** Add/Edit driver dialog. `driver` present = edit mode. Drivers are data records only — no login. */
export const DriverFormDialog = ({ visible, driver, onHide, onSuccess }) => {
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [cnic, setCnic] = useState("");
  const [licenseNumber, setLicenseNumber] = useState("");
  const [status, setStatus] = useState("active");
  const [notes, setNotes] = useState("");

  const { createDriver, updateDriver, isLoading } = useAmbulance();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const isEdit = !!driver?._id;

  useEffect(() => {
    if (visible) {
      setName(driver?.name || "");
      setPhone(driver?.phone || "");
      setCnic(driver?.cnic || "");
      setLicenseNumber(driver?.licenseNumber || "");
      setStatus(driver?.status || "active");
      setNotes(driver?.notes || "");
    }
  }, [visible, driver]);

  const isFormValid = name.trim().length > 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;
    const payload = { name: name.trim(), phone: phone.trim(), cnic: cnic.trim(), licenseNumber: licenseNumber.trim(), status, notes: notes.trim() };
    try {
      const response = isEdit
        ? await updateDriver(driver._id, payload)
        : await createDriver(payload);
      showGlobalToast({ severity: "success", summary: "Success", detail: response?.message, life: 3000 });
      onSuccess?.();
      onHide();
    } catch (error) {
      showGlobalToast({
        severity: "error", summary: "Error",
        detail: error?.response?.data?.message || "Failed to save driver", life: 4000,
      });
    }
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "32rem" }}
      breakpoints={{ "960px": "90vw" }}
      header={isEdit ? "Edit Driver" : "Add Driver"}
      modal
      draggable={false}
      onHide={onHide}
    >
      <form onSubmit={handleSubmit} className="space-y-4 pt-2">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2 sm:col-span-2">
            <label htmlFor="name">Driver Name *</label>
            <InputText id="name" placeholder="Name" value={name} onChange={(e) => setName(e.target.value)} required autoFocus />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="phone">Phone</label>
            <InputText id="phone" placeholder="03xx-xxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="cnic">CNIC</label>
            <InputText id="cnic" placeholder="xxxxx-xxxxxxx-x" value={cnic} onChange={(e) => setCnic(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="licenseNumber">License Number</label>
            <InputText id="licenseNumber" value={licenseNumber} onChange={(e) => setLicenseNumber(e.target.value)} />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="status">Status</label>
            <Dropdown id="status" value={status} options={STATUS_OPTIONS} onChange={(e) => setStatus(e.value)} />
          </div>
          <div className="flex flex-col gap-2 sm:col-span-2">
            <label htmlFor="notes">Notes</label>
            <InputTextarea id="notes" rows={2} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
        </div>
        <div className="flex gap-2 justify-end">
          <Button type="button" label="Cancel" severity="secondary" outlined size="small" icon="pi pi-times" onClick={onHide} />
          <Button type="submit" label={isEdit ? "Save Changes" : "Add Driver"} icon={isEdit ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading} disabled={!isFormValid || isLoading} size="small" />
        </div>
      </form>
    </Dialog>
  );
};
