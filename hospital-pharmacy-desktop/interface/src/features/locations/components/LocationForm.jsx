import { useState, useContext, useEffect } from "react";
import { InputText } from "primereact/inputtext";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { useLocation } from "../hooks/useLocation";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const TYPE_OPTIONS = [
  { label: "District", value: "district" },
  { label: "Tehsil", value: "tehsil" },
  { label: "Union Council", value: "uc" },
  { label: "Village", value: "village" },
];

const STATUS_OPTIONS = [
  { label: "Active", value: "active" },
  { label: "Inactive", value: "inactive" },
];

// Parent level for each type (null = top-level district, no parent).
const PARENT_OF = { district: null, tehsil: "district", uc: "tehsil", village: "uc" };
const PARENT_LABEL = { district: "District", tehsil: "Tehsil", uc: "Union Council" };

const LocationForm = ({ initialData, onSuccess, onCancel, mode = "create" }) => {
  const [name, setName] = useState(initialData?.name || "");
  const [type, setType] = useState(initialData?.type || "district");
  const [parentId, setParentId] = useState(initialData?.parentId || null);
  const [status, setStatus] = useState(initialData?.status || "active");
  const [parentOptions, setParentOptions] = useState([]);

  const { createLocation, updateLocation, getChildren, isLoading } = useLocation();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const parentType = PARENT_OF[type];

  // Load candidate parents whenever the selected type changes.
  useEffect(() => {
    (async () => {
      if (!parentType) {
        setParentOptions([]);
        setParentId(null);
        return;
      }
      const parents = await getChildren(parentType);
      setParentOptions(parents.map((p) => ({ label: p.name, value: p._id })));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [type]);

  const isFormValid = name.trim() && type && (!parentType || parentId);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!isFormValid) return;

    const payload = {
      name: name.trim(),
      type,
      parentId: parentType ? parentId : "",
      status,
    };

    try {
      const response =
        mode === "edit" && initialData?._id
          ? await updateLocation(initialData._id, payload)
          : await createLocation(payload);

      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });

      if (mode !== "edit") {
        setName("");
        // keep type + parent so the admin can add siblings quickly
      }
      onSuccess?.();
    } catch (error) {
      console.error(error);
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Failed to save location"}`,
        life: 3000,
      });
    }
  };

  return (
    <form onSubmit={handleSubmit} className="space-y-4">
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div className="flex flex-col gap-2">
          <label htmlFor="type">Level</label>
          <Dropdown
            id="type"
            value={type}
            options={TYPE_OPTIONS}
            onChange={(e) => setType(e.value)}
            placeholder="Select level"
          />
        </div>
        {parentType && (
          <div className="flex flex-col gap-2">
            <label htmlFor="parent">Parent {PARENT_LABEL[type]}</label>
            <Dropdown
              id="parent"
              value={parentId}
              options={parentOptions}
              onChange={(e) => setParentId(e.value)}
              placeholder={`Select parent ${PARENT_LABEL[type].toLowerCase()}`}
              filter
              emptyMessage={`No ${PARENT_LABEL[type].toLowerCase()} yet — add one first`}
            />
          </div>
        )}
        <div className="flex flex-col gap-2">
          <label htmlFor="name">Name</label>
          <InputText
            id="name"
            placeholder="e.g. Bagh"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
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
          label={mode === "edit" ? "Save Changes" : "Create Location"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
          loading={isLoading}
          disabled={!isFormValid || isLoading}
          size="small"
        />
      </div>
    </form>
  );
};

export default LocationForm;
