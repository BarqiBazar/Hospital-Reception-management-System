import { useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { InputMask } from "primereact/inputmask";
import { usePatient } from "../hooks/usePatient";
import { useSettings } from "@/hooks/useSettings";
import { LocationCascade } from "@/features/locations/components/LocationCascade";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { normalizePatientTypes, resolvePatientTypeName, cardFieldLabel } from "@/features/settings/utils/patientBilling";
import { formatCnic, isValidCnic } from "@/utils/cnic";

const GENDER_OPTIONS = [
  { label: "Male", value: "male" },
  { label: "Female", value: "female" },
  { label: "Other", value: "other" },
];

/**
 * PatientForm — handles both creation and editing.
 * Government-hospital registration fields (Phase 4): father/husband name, gender, age,
 * and a cascading District -> Tehsil -> Union Council -> Village location.
 */
export const PatientForm = ({
  initialData,
  onSuccess,
  onCancel,
  mode = "create", // 'create' or 'edit'
}) => {
  const [formData, setFormData] = useState({
    patientName: initialData?.name || "",
    patientPhone: initialData?.phone || null,
    fatherHusbandName: initialData?.fatherHusbandName || "",
    gender: initialData?.gender || "",
    age: initialData?.age ?? null,
    location: initialData?.location || null,
    patientType: initialData?.patientType || "",
    cardNumber: initialData?.cardNumber || "",
    cnic: initialData?.cnic || "",
  });
  // Required of every patient (the server refuses without it). The warning waits until something is typed.
  const cnicOk = isValidCnic(formData.cnic);
  const cnicBad = !!formData.cnic.trim() && !cnicOk;

  const { showGlobalToast } = useContext(GlobalToastContext);
  const { isLoading, createPatient, updatePatient } = usePatient();
  const { settings } = useSettings();

  // Patient categories are configured by the Super Admin (Hospital Setup); card types capture a card number.
  const patientTypes = normalizePatientTypes(settings?.patientTypes);
  const patientTypeOptions = patientTypes.map((t) => ({ label: t.name, value: t.name }));
  // A record saved under a retired category ("Service Card") reads as its replacement ("Government
  // Employee"), so the dropdown never shows a blank selection — and saves the current name back.
  const patientType = resolvePatientTypeName(patientTypes, formData.patientType);
  const selectedType = patientTypes.find((t) => t.name === patientType);
  const needsCard = !!selectedType?.requiresCard;

  const set = (patch) => setFormData((prev) => ({ ...prev, ...patch }));

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!cnicOk) return;

    try {
      let createdPatient = null;
      const payload = { ...formData, patientType };

      if (mode === "edit" && initialData?._id) {
        const response = await updatePatient(initialData._id, payload);
        showGlobalToast({
          severity: "success",
          summary: "Success",
          detail: `${response?.message}`,
          life: 3000,
        });
      } else {
        const response = (createdPatient = await createPatient(payload));
        showGlobalToast({
          severity: "success",
          summary: "Success",
          detail: `${response?.message}`,
          life: 3000,
        });
        setFormData({
          patientName: "",
          patientPhone: null,
          fatherHusbandName: "",
          gender: "",
          age: null,
          location: null,
          patientType: "",
          cardNumber: "",
          cnic: "",
        });
      }

      onSuccess?.(createdPatient);
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to save patient"}`,
        life: 3000,
      });
    }
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit} className="space-y-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="flex flex-col gap-2">
            <label htmlFor="newPatientName" className="font-semibold">
              Patient Name
            </label>
            <InputText
              id="newPatientName"
              name="patientName"
              value={formData.patientName}
              className="w-full"
              onChange={(e) => set({ patientName: e.target.value })}
              placeholder="Enter patient name"
              required
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="fatherHusbandName" className="font-semibold">
              Father / Husband Name
            </label>
            <InputText
              id="fatherHusbandName"
              name="fatherHusbandName"
              value={formData.fatherHusbandName}
              className="w-full"
              onChange={(e) => set({ fatherHusbandName: e.target.value })}
              placeholder="Enter father / husband name"
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="gender" className="font-semibold">Gender</label>
            <Dropdown
              id="gender"
              value={formData.gender}
              options={GENDER_OPTIONS}
              onChange={(e) => set({ gender: e.value })}
              placeholder="Select gender"
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="age" className="font-semibold">Age (years)</label>
            <InputNumber
              id="age"
              value={formData.age}
              onValueChange={(e) => set({ age: e.value ?? null })}
              min={0}
              max={150}
              placeholder="Age"
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="newPatientPhoneNumber" className="font-semibold">
              Phone Number
            </label>
            <InputText
              id="newPatientPhoneNumber"
              name="patientPhone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              keyfilter={/[\d+\-\s]/}
              value={formData.patientPhone || ""}
              onChange={(e) => set({ patientPhone: e.target.value })}
              placeholder="e.g. 0300-1234567"
              required
              className="w-full"
            />
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="cnic" className="font-semibold">CNIC *</label>
            <InputText
              id="cnic"
              name="cnic"
              inputMode="numeric"
              value={formData.cnic}
              onChange={(e) => set({ cnic: formatCnic(e.target.value) })}
              placeholder="99999-9999999-9"
              required
              className={`w-full ${cnicBad ? "p-invalid" : ""}`}
            />
            <small className={cnicBad ? "text-red-500" : "text-gray-500"}>
              {cnicBad ? "A CNIC has 13 digits." : "Required (for a child, the parent's CNIC)."}
            </small>
          </div>
          <div className="flex flex-col gap-2">
            <label htmlFor="patientType" className="font-semibold">Patient Type</label>
            <Dropdown
              id="patientType"
              value={patientType}
              options={patientTypeOptions}
              onChange={(e) => set({ patientType: e.value, cardNumber: "" })}
              placeholder="Select patient type"
            />
          </div>
          {needsCard && (
            <div className="flex flex-col gap-2">
              <label htmlFor="cardNumber" className="font-semibold">{cardFieldLabel(selectedType)}</label>
              <InputText
                id="cardNumber"
                value={formData.cardNumber}
                onChange={(e) => set({ cardNumber: e.target.value })}
                placeholder="Card number"
                className="w-full"
              />
            </div>
          )}
        </div>

        <div className="flex flex-col gap-2">
          <label className="font-semibold">Location</label>
          <small className="text-gray-500 -mt-1">
            Select from top to bottom — each level filters the next.
          </small>
          <LocationCascade
            value={formData.location}
            onChange={(loc) => set({ location: loc })}
          />
        </div>

        <div className="flex gap-2 justify-end">
          {onCancel && (
            <Button
              type="button"
              label="Cancel"
              severity="secondary"
              outlined
              icon="pi pi-times"
              onClick={onCancel}
            />
          )}
          <Button
            type="submit"
            label={mode === "edit" ? "Save Changes" : "Create Patient"}
            icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading}
            disabled={isLoading || !cnicOk}
          />
        </div>
      </form>
    </div>
  );
};
