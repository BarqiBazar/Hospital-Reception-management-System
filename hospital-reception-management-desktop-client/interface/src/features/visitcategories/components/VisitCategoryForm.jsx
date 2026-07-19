import { useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { useVisitCategory } from "../hooks/useVisitCategory";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

// A category's code determines how its fee is computed:
//   general / emergency -> flat fee (entered here)
//   laboratory          -> sum of selected lab test prices (no flat fee)
//   health_card         -> program-paid / non-cash (no flat fee)
const CODE_OPTIONS = [
  { label: "General OPD (flat fee)", value: "general" },
  { label: "Emergency OPD (flat fee)", value: "emergency" },
  { label: "Laboratory (sum of test prices)", value: "laboratory" },
  { label: "Health Card (non-cash / program)", value: "health_card" },
];

const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Inactive", value: "inactive" },
];

const isFlatCode = (code) => code === "general" || code === "emergency";

const VisitCategoryForm = ({ initialData, onSuccess, onCancel, mode = "create" }) => {
  const [name, setName] = useState(initialData?.name || "");
  const [code, setCode] = useState(initialData?.code || "general");
  const [fee, setFee] = useState(initialData?.fee ?? 0);
  const [status, setStatus] = useState(initialData?.status || "active");

  const { createVisitCategory, updateVisitCategory, isLoading } = useVisitCategory();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const flat = isFlatCode(code);
  const isFormValid = name.trim() && code && (!flat || Number(fee) >= 0);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    const payload = {
      name: name.trim(),
      code,
      // Only flat categories carry a fee; lab/health-card are priced elsewhere.
      fee: flat ? Number(fee) || 0 : 0,
      status,
    };

    try {
      const response =
        mode === "edit" && initialData?._id
          ? await updateVisitCategory(initialData._id, payload)
          : await createVisitCategory(payload);

      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });

      if (mode !== "edit") {
        setName("");
        setCode("general");
        setFee(0);
        setStatus("active");
      }
      onSuccess?.();
    } catch (error) {
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to save visit category"}`,
        life: 3000,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="name">Category Name</label>
          <InputText
            id="name"
            placeholder="e.g. General OPD"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="code">Billing Type</label>
          <Dropdown
            id="code"
            value={code}
            options={CODE_OPTIONS}
            onChange={(e) => setCode(e.value)}
            placeholder="Select billing type"
          />
        </div>
        {flat && (
          <div className="flex flex-col gap-2">
            <label htmlFor="fee">Flat Fee (PKR)</label>
            <InputNumber
              id="fee"
              value={fee}
              onValueChange={(e) => setFee(e.value ?? 0)}
              mode="currency"
              currency="PKR"
              currencyDisplay="code"
              locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
              min={0}
              placeholder="0"
            />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <label htmlFor="status">Status</label>
          <Dropdown
            id="status"
            value={status}
            options={STATUS_OPTIONS}
            onChange={(e) => setStatus(e.value)}
            placeholder="Select status"
          />
        </div>
      </div>

      {!flat && (
        <small className="text-gray-500 block">
          {code === "laboratory"
            ? "Laboratory fees are the sum of the selected lab tests — no flat fee here."
            : "Health Card visits are recorded as program-paid (non-cash) — no flat fee here."}
        </small>
      )}

      <div className="flex gap-2 justify-end">
        {onCancel && (
          <Button
            type="button"
            label="Cancel"
            severity="secondary"
            outlined
            size="small"
            icon="pi pi-times"
            onClick={onCancel}
          />
        )}
        <Button
          type="submit"
          label={mode === "edit" ? "Save Changes" : "Create Category"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
          loading={isLoading}
          disabled={!isFormValid || isLoading}
          size="small"
        />
      </div>
    </form>
  );
};

export default VisitCategoryForm;
