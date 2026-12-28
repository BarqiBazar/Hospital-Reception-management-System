import { useEffect, useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { InputSwitch } from "primereact/inputswitch";

import { useSetting } from "../hooks/useSetting";
import { useMacAddress } from "@/hooks/useMacAddress";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useSettings } from "@/hooks/useSettings";

export const SettingsForm = ({ initialData, onSuccess, onCancel }) => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { settings, bookedAppointmentsCount } = useSettings();
  const [isValidTime, setIsValidTime] = useState(true);

  // Consolidate all form data including systemType, serverIp, macAddress
  const [formData, setFormData] = useState({
    clinicName: initialData?.clinicName || "",
    clinicLocation: initialData?.clinicLocation || "",
    clinicContactNumber: initialData?.clinicContactNumber || "",
    clinicSecondContactNumber: initialData?.clinicSecondContactNumber || "",
    appointmentGap: initialData?.appointmentGap || 5,
    appointmentStartTime: initialData?.appointmentStartTime || "09:00",
    appointmentEndTime: initialData?.appointmentEndTime || "17:00",
    logo: initialData?.logo || "",
    hospitalFee: initialData?.hospitalFee ?? 0,
    receiptFooter: initialData?.receiptFooter || "",
    receiptHeaderLine: initialData?.receiptHeaderLine || "",
    slipLogos: initialData?.slipLogos !== false,
  });

  const [previewImage, setPreviewImage] = useState(formData.logo || "");
  const { createSetting, isLoading } = useSetting();
  const [isFormValid, setIsFormValid] = useState(false);
  // Which required fields are still empty — shown next to Save so a disabled button explains itself.
  const [missingFields, setMissingFields] = useState([]);

  useEffect(() => {
    loadSettings();
  }, [settings]);

  const loadSettings = async () => {
    try {
      const loaded = {
        clinicName: settings?.clinicName || "",
        clinicLocation: settings?.clinicLocation || "",
        clinicContactNumber: settings?.clinicContactNumber || "",
        clinicSecondContactNumber: settings?.clinicSecondContactNumber || "",
        appointmentGap: settings?.appointmentGap || 5,
        appointmentStartTime: settings?.appointmentStartTime || "09:00",
        appointmentEndTime: settings?.appointmentEndTime || "17:00",
        logo: settings?.logo || "",
        hospitalFee: settings?.hospitalFee ?? 0,
        receiptFooter: settings?.receiptFooter || "",
        receiptHeaderLine: settings?.receiptHeaderLine || "",
        slipLogos: settings?.slipLogos !== false,
      };
      setFormData((prevData) => ({ ...prevData, ...loaded }));
      // Validate what was just loaded. Without this `isFormValid` stayed false after every load, so
      // Save was dead until the user retyped one of the required text fields — and toggling a switch
      // or editing an optional field could never wake it up.
      validateForm({ ...formData, ...loaded });
      validateTime(loaded.appointmentStartTime, loaded.appointmentEndTime);
      setPreviewImage(settings?.logo || "");
    } catch (error) {
      console.error("Error loading settings", error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: "Failed to load settings",
      });
    }
  };

  const validateTime = (appointmentStartTime, appointmentEndTime) => {
    const [startH, startM] = appointmentStartTime.split(":").map(Number);
    const [endH, endM] = appointmentEndTime.split(":").map(Number);
    const isValid = startH < endH || (startH === endH && startM < endM);
    setIsValidTime(isValid);
  };

  const REQUIRED = [
    { field: "clinicName", label: "Hospital Name" },
    { field: "clinicLocation", label: "Hospital Location" },
    { field: "clinicContactNumber", label: "Hospital Contact Number" },
    { field: "appointmentStartTime", label: "Appointment Start Time" },
    { field: "appointmentEndTime", label: "Appointment End Time" },
  ];

  const validateForm = (data) => {
    const missing = REQUIRED.filter((r) => !`${data[r.field] ?? ""}`.trim().length);
    setMissingFields(missing.map((r) => r.label));
    setIsFormValid(missing.length === 0);
  };

  /**
   * Set one field from a control that is not a text input (a switch, a picker).
   *
   * It re-validates for the same reason `handleChange` does: validity is recomputed from the whole
   * form on every edit, so a control that skips it leaves the Save button stale.
   */
  const setField = (name, value) => {
    setFormData((prev) => ({ ...prev, [name]: value }));
    validateForm({ ...formData, [name]: value });
  };

  const handleChange = (e) => {
    const { name, value } = e.target;
    const trimmedValue = value.trimStart(); // Trim spaces only from the beginning while typing

    setFormData((prevData) => ({ ...prevData, [name]: trimmedValue }));
    validateForm({ ...formData, [name]: trimmedValue });

    if (name === "appointmentStartTime" || name === "appointmentEndTime") {
      validateTime(
        name === "appointmentStartTime"
          ? trimmedValue
          : formData.appointmentStartTime,
        name === "appointmentEndTime"
          ? trimmedValue
          : formData.appointmentEndTime
      );
    }
  };

  const handleFileChange = (e) => {
    const file = e.target.files[0];
    if (!file) return;

    if (!file.type.startsWith("image/")) {
      showGlobalToast({
        severity: "error",
        summary: "Invalid File",
        detail: "Please select a valid image file.",
      });
      return;
    }

    const reader = new FileReader();
    reader.onloadend = () => {
      const base64 = reader.result;
      setFormData((prevData) => ({ ...prevData, logo: base64 }));
      setPreviewImage(base64);
    };
    reader.readAsDataURL(file);
  };

  const handleNumberChange = (e, field) => {
    if (e.value >= 5 && e.value <= 60) {
      setFormData((prevData) => ({ ...prevData, [field]: e.value }));
    }
  };

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (
      bookedAppointmentsCount > 0 &&
      formData.appointmentGap !== settings.appointmentGap
    ) {
      showGlobalToast({
        severity: "error",
        summary: "Cannot Update",
        detail: `There are ${bookedAppointmentsCount} booked appointments using the current gap. You cannot change the appointment gap.`,
      });
      return;
    }

    // Trim all input values before saving
    const cleanedData = {
      ...formData,
      clinicName: formData.clinicName.trim(),
      clinicLocation: formData.clinicLocation.trim(),
      receiptHeaderLine: (formData.receiptHeaderLine || "").trim(),
      clinicContactNumber: formData.clinicContactNumber.trim(),
      clinicSecondContactNumber: formData.clinicSecondContactNumber.trim(),
      appointmentStartTime: formData.appointmentStartTime.trim(),
      appointmentEndTime: formData.appointmentEndTime.trim(),
    };

    // Validate again before submission
    validateForm(cleanedData);
    if (!isFormValid) {
      showGlobalToast({
        severity: "error",
        summary: "Invalid Input",
        detail: "Please fill in all required fields properly.",
      });
      return;
    }

    if (!isValidTime) {
      showGlobalToast({
        severity: "error",
        summary: "Invalid Time",
        detail: "Start time must be before end time.",
      });
      return;
    }

    try {
      let response = await createSetting(cleanedData);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
      });
      onSuccess?.();
    } catch (error) {
      console.error(error);
    }
  };

  return (
    <div className="w-full">
      <div className="p-fluid w-full">
        <form className="space-y-4" onSubmit={handleSubmit}>
          <fieldset className="border rounded-sm p-4">
            <legend className="text-xl font-semibold">
              General System Settings
            </legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
              {/* Hospital Name */}
              <div className="w-full">
                <label htmlFor="clinicName">Hospital Name</label>
                <InputText
                  id="clinicName"
                  name="clinicName"
                  value={formData.clinicName}
                  placeholder="e.g. District Headquarter Hospital, Bagh"
                  required
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
              </div>

              {/* Hospital Location */}
              <div className="w-full">
                <label htmlFor="clinicLocation">Hospital Location</label>
                <InputText
                  id="clinicLocation"
                  name="clinicLocation"
                  value={formData.clinicLocation}
                  placeholder="e.g. Bagh, Azad Jammu & Kashmir"
                  required
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
              </div>

              {/* Hospital Contact Numbers */}
              <div className="w-full">
                <label htmlFor="clinicContactNumber">
                  Hospital Contact Number
                </label>
                <InputText
                  id="clinicContactNumber"
                  name="clinicContactNumber"
                  value={formData.clinicContactNumber}
                  placeholder="9999-9999999"
                  required
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
              </div>
              <div className="w-full">
                <label htmlFor="clinicSecondContactNumber">
                  Second Contact Number
                </label>
                <InputText
                  id="clinicSecondContactNumber"
                  name="clinicSecondContactNumber"
                  value={formData.clinicSecondContactNumber}
                  placeholder="9999-9999999"
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
              </div>
              {/* What heads every printed slip. Split from the footer line because they answer
                  different questions: the header states the ISSUING AUTHORITY, the footer is a
                  closing note. Printing the same sentence in both places wasted a line on a slip
                  where lines are the scarce thing. */}
              <div className="w-full sm:col-span-2">
                <label htmlFor="receiptHeaderLine">Receipt Header Line (authority)</label>
                <InputText
                  id="receiptHeaderLine"
                  name="receiptHeaderLine"
                  value={formData.receiptHeaderLine}
                  placeholder="e.g. Government of AJK - Health Department"
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
                <small className="text-gray-500">
                  Printed full width under the hospital name, between the two government emblems.
                  Leave blank to reuse the footer line.
                </small>
              </div>
              {/* Government emblems on slips */}
              <div className="w-full sm:col-span-2 flex items-start gap-3">
                <InputSwitch
                  checked={!!formData.slipLogos}
                  onChange={(e) => setField("slipLogos", e.value)}
                />
                <div>
                  <label className="block">Government emblems on slips</label>
                  <small className="text-gray-500">
                    The two emblems print either side of the hospital name. Turn off for a plain
                    text letterhead — slightly faster to print and a little less ink.
                  </small>
                </div>
              </div>
              {/* Receipt footer line */}
              <div className="w-full sm:col-span-2">
                <label htmlFor="receiptFooter">Receipt Footer Line</label>
                <InputText
                  id="receiptFooter"
                  name="receiptFooter"
                  value={formData.receiptFooter}
                  placeholder="e.g. Retain this slip for your next visit"
                  onChange={handleChange}
                  className=".p-inputtext-sm"
                />
              </div>
              {/* Logo */}
              <div className="w-full">
                <label htmlFor="logo">Hospital Logo (shown on receipts &amp; navbar)</label>
                <input
                  type="file"
                  accept="image/*"
                  onChange={handleFileChange}
                />
              </div>
              {/* Logo Preview */}
              {previewImage && (
                <div className="w-full">
                  <label>Preview:</label>
                  <img
                    src={previewImage}
                    alt="Logo Preview"
                    style={{
                      width: "100px",
                      height: "100px",
                      objectFit: "cover",
                    }}
                  />
                </div>
              )}
            </div>
          </fieldset>
          <hr />
          {/* Appointment Settings */}
          <fieldset className="border rounded-sm p-4">
            <legend className="text-xl font-semibold">
              Appointment Settings
            </legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
              <div className="w-full">
                <label htmlFor="appointmentGap">
                  <strong>Appointment Duration</strong>
                  <em>(In Minutes, Min 5 - Max 60)</em>
                </label>
                <InputNumber
                  id="appointmentGap"
                  name="appointmentGap"
                  value={formData.appointmentGap}
                  placeholder="Appointment Duration"
                  required
                  min={5}
                  step={5}
                  max={60}
                  className=".p-inputtext-sm"
                  onChange={(e) => handleNumberChange(e, "appointmentGap")}
                  disabled={bookedAppointmentsCount > 0}
                />
              </div>
              {/* Appointment Start Time */}
              <div className="w-full">
                <label>
                  <strong>Appointment Start Time</strong>
                  <em>(When daily booking hours begin)</em>
                </label>
                <InputText
                  id="appointmentStartTime"
                  name="appointmentStartTime"
                  value={formData.appointmentStartTime}
                  onChange={handleChange}
                  placeholder="HH:MM"
                  className=".p-inputtext-sm"
                  disabled={bookedAppointmentsCount > 0}
                />
              </div>

              {/* Appointment End time */}
              <div className="w-full">
                <label>
                  <strong>Appointment Start Time</strong>
                  <em>(When daily booking hours ends)</em>
                </label>
                <InputText
                  id="appointmentEndTime"
                  name="appointmentEndTime"
                  value={formData.appointmentEndTime}
                  onChange={handleChange}
                  placeholder="HH:MM"
                  className=".p-inputtext-sm"
                  disabled={bookedAppointmentsCount > 0}
                />
              </div>
            </div>
            {!isValidTime && (
              <p className="mt-2 text-red-500">
                Start time must be before end time!
              </p>
            )}

            {bookedAppointmentsCount > 0 && (
              <p className="mt-2 text-red-500">
                Cannot change appointment settings as {bookedAppointmentsCount}{" "}
                booked appointments exists that are created while these settings are active.
              </p>
            )}
          </fieldset>
          <hr />
          {/* Fees */}
          <fieldset className="border rounded-sm p-4">
            <legend className="text-xl font-semibold">Fees</legend>
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 md:grid-cols-3">
              <div className="w-full">
                <label htmlFor="hospitalFee">
                  <strong>Hospital Fee</strong>
                  <em> (added to each consultation)</em>
                </label>
                <InputNumber
                  id="hospitalFee"
                  name="hospitalFee"
                  value={formData.hospitalFee}
                  onValueChange={(e) =>
                    setFormData((prev) => ({ ...prev, hospitalFee: e.value ?? 0 }))
                  }
                  mode="currency"
                  currency="PKR"
                  currencyDisplay="code"
                  locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                  min={0}
                  placeholder="0"
                  className=".p-inputtext-sm"
                />
              </div>
            </div>
          </fieldset>

          {/* A disabled Save with no explanation is indistinguishable from a broken one. Say exactly
              what is missing, and where. */}
          <div className="flex flex-wrap items-center gap-3">
            <Button
              type="submit"
              label={isLoading ? "Saving..." : "Save"}
              className="p-mt-2 p-button-primary"
              disabled={isLoading || !isValidTime || !isFormValid}
              loading={isLoading}
            />
            {missingFields.length ? (
              <span className="text-sm" style={{ color: "#b45309" }}>
                <i className="pi pi-exclamation-circle mr-1" />
                Fill in {missingFields.join(", ")} to save.
              </span>
            ) : null}
            {!isValidTime ? (
              <span className="text-sm" style={{ color: "#dc2626" }}>
                <i className="pi pi-exclamation-circle mr-1" />
                Appointment end time must be after the start time.
              </span>
            ) : null}
          </div>
        </form>
      </div>
    </div>
  );
};
