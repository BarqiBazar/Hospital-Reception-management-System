import { useState, useContext } from "react";
import { InputText } from "primereact/inputtext";
import { Button } from "primereact/button";
import { useExpenseCategory } from "../hooks/useExpenseCategory";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";


/**
 * CategoryForm component that handles both creation and editing
 */
export const ExpenseCategoryForm = ({
  initialData,
  onSuccess,
  onCancel,
  mode = "create", // 'create' or 'edit'
}) => {
  const [categoryName, setCategoryName] = useState(initialData?.name || "");
  const { createCategory, updateCategory, isLoading } = useExpenseCategory();
  const { showGlobalToast } = useContext(GlobalToastContext)

  const handleSubmit = async (e) => {
    e.preventDefault();
    try {
      if (mode === "edit" && initialData?._id) {
        let response = await updateCategory(initialData._id, categoryName);
        showGlobalToast({
          severity: 'success',
          summary: 'Success',
          detail: `${response?.message}`,
          life: 3000,
        });
      } else {
        let response = await createCategory(categoryName);
        showGlobalToast({
          severity: 'success',
          summary: 'Success',
          detail: `${response?.message}`,
          life: 3000,
        });
      }
      setCategoryName("");
      onSuccess?.();
    } catch (error) {
      console.error(error);
    }
  };
  return (
    <div className="w-full">
      <form onSubmit={handleSubmit}>
        <div className="mb-3">
          <label
            htmlFor="categoryname"
            className="block text-900 font-medium mb-2"
          >
            Enter category name
          </label>
          <InputText
            id="categoryname"
            type="text"
            placeholder="Category Name"
            className="w-full mb-3"
            value={categoryName}
            onChange={(e) => setCategoryName(e.target.value)}
            required
          />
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
            label={mode === "edit" ? "Save Changes" : "Create Category"}
            icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
            loading={isLoading}
            disabled={isLoading}
            size="small"
          />
        </div>
      </form>
    </div>
  );
};
