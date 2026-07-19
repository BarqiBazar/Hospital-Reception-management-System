import { useEffect, useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";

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
  });

  const [previewImage, setPreviewImage] = useState(formData.logo || "");
  const { createSetting, isLoading } = useSetting();
  const [isFormValid, setIsFormValid] = useState(false);

  useEffect(() => {
    loadSettings();
  }, [settings]);

  const loadSettings = async () => {
    try {
      setFormData((prevData) => ({
        ...prevData,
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
      }));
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

  const validateForm = (data) => {
    const requiredFields = [
      "clinicName",
      "clinicLocation",
      "clinicContactNumber",
      "appointmentStartTime",
      "appointmentEndTime",
    ];

    const isValid = requiredFields.every(
      (field) => data[field]?.trim().length > 0
    );
    setIsFormValid(isValid);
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
              {/* Receipt footer line */}
              <div className="w-full sm:col-span-2">
                <label htmlFor="receiptFooter">Receipt Footer Line</label>
                <InputText
                  id="receiptFooter"
                  name="receiptFooter"
                  value={formData.receiptFooter}
                  placeholder="e.g. Government of AJK — Health Department"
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

          <Button
            type="submit"
            label={isLoading ? "Saving..." : "Save"}
            className="p-mt-2 p-button-primary"
            disabled={isLoading || !isValidTime || !isFormValid}
            loading={isLoading}
          />
        </form>
      </div>
    </div>
  );
};
