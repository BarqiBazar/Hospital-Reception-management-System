import { useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { InputNumber } from "primereact/inputnumber";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { useProcedure } from "../hooks/useProcedure";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Inactive", value: "inactive" },
];

const ProcedureForm = ({ initialData, onSuccess, onCancel, mode = "create" }) => {
  const [name, setName] = useState(initialData?.name || "");
  const [category, setCategory] = useState(initialData?.category || "");
  const [price, setPrice] = useState(initialData?.price ?? 0);
  const [status, setStatus] = useState(initialData?.status || "active");

  const { createProcedure, updateProcedure, isLoading } = useProcedure();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const isFormValid = name.trim() && Number(price) >= 0;

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    const payload = {
      name: name.trim(),
      category: category.trim(),
      price: Number(price) || 0,
      status,
    };

    try {
      const response =
        mode === "edit" && initialData?._id
          ? await updateProcedure(initialData._id, payload)
          : await createProcedure(payload);

      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });

      if (mode !== "edit") {
        setName("");
        setCategory("");
        setPrice(0);
        setStatus("active");
      }
      onSuccess?.();
    } catch (error) {
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to save procedure"}`,
        life: 3000,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="name">Procedure Name</label>
          <InputText
            id="name"
            placeholder="e.g. Appendectomy"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="category">Category</label>
          <InputText
            id="category"
            placeholder="e.g. Surgery"
            value={category}
            onChange={(e) => setCategory(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2">
          <label htmlFor="price">Price (PKR)</label>
          <InputNumber
            id="price"
            value={price}
            onValueChange={(e) => setPrice(e.value ?? 0)}
            mode="currency"
            currency="PKR"
            currencyDisplay="code"
            locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
            min={0}
            placeholder="0"
          />
        </div>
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
          label={mode === "edit" ? "Save Changes" : "Create Procedure"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
          loading={isLoading}
          disabled={!isFormValid || isLoading}
          size="small"
        />
      </div>
    </form>
  );
};

export default ProcedureForm;
