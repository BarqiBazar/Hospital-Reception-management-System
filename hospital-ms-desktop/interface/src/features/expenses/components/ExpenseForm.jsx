import { useState, useContext, useEffect, useRef } from "react";
import { InputTextarea } from "primereact/inputtextarea";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown";
import { useExpense } from "../hooks/useExpense";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useExpenseCategory } from "../../expensecategories/hooks/useExpenseCategory";

/**
 * Add / edit an expense. In edit mode it updates the existing record;
 * otherwise it creates a new one.
 */
export const ExpenseForm = ({
  initialData,
  onSuccess,
  onCancel,
  mode = "create",
}) => {
  const [description, setDescription] = useState(initialData?.description || "");
  const [amount, setAmount] = useState(initialData?.amount || null);
  const [selectedCategory, setSelectedCategory] = useState(null);
  const [categories, setCategories] = useState([]);
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { createExpense, updateExpense, isLoading } = useExpense();
  const { getAllCategories } = useExpenseCategory();
  const descRef = useRef(null);

  useEffect(() => {
    const fetchCategories = async () => {
      const response = await getAllCategories();
      if (response && response.categories) {
        setCategories(response.categories);
        // Pre-select the category on edit (stored as a plain string name).
        const currentName =
          initialData?.selectedCategory ||
          initialData?.categoryName ||
          initialData?.category?.name;
        if (currentName) {
          const match = response.categories.find((c) => c.name === currentName);
          if (match) setSelectedCategory(match);
        }
      }
    };
    fetchCategories();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    descRef.current?.focus();
  }, []);

  const handleSubmit = async (e) => {
    e.preventDefault();
    const payload = {
      description,
      amount,
      selectedCategory: selectedCategory ? selectedCategory.name : null,
    };
    try {
      const response =
        mode === "edit" && initialData?._id
          ? await updateExpense(initialData._id, payload)
          : await createExpense(payload.description, payload.amount, payload.selectedCategory);
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      if (mode !== "edit") {
        setAmount(null);
        setDescription("");
        setSelectedCategory(null);
        descRef.current?.focus();
      }
      onSuccess?.();
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message || "Something went wrong"}`,
        life: 3000,
      });
    }
  };

  const lbl = "block text-sm font-semibold text-gray-600 mb-1";

  return (
    <form onSubmit={handleSubmit} className="w-full space-y-4">
      <div>
        <label htmlFor="description" className={lbl}>
          Description
        </label>
        <InputTextarea
          id="description"
          ref={descRef}
          placeholder="What was this expense for?"
          className="w-full"
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          required
          autoResize
          rows={2}
        />
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
        <div>
          <label htmlFor="amount" className={lbl}>
            Amount (Rs)
          </label>
          <InputNumber
            id="amount"
            placeholder="0"
            className="w-full"
            inputClassName="w-full"
            value={amount}
            onValueChange={(e) => setAmount(e.value)}
            required
            min={0}
            mode="currency"
            currency="PKR"
            locale="en-PK"
          />
        </div>
        <div>
          <label htmlFor="category" className={lbl}>
            Category
          </label>
          <Dropdown
            id="category"
            value={selectedCategory}
            options={categories}
            onChange={(e) => setSelectedCategory(e.value)}
            optionLabel="name"
            placeholder="Select a category"
            filter
            className="w-full"
          />
        </div>
      </div>

      <div className="flex gap-2 justify-end pt-1">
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
          label={mode === "edit" ? "Save Changes" : "Add Expense"}
          icon={mode === "edit" ? "pi pi-check" : "pi pi-plus"}
          loading={isLoading}
          disabled={isLoading}
        />
      </div>
    </form>
  );
};
