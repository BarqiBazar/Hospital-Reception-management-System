import { useState, useContext, useEffect } from "react";
import { InputTextarea } from "primereact/inputtextarea";
import { InputNumber } from "primereact/inputnumber";
import { Button } from "primereact/button";
import { Dropdown } from "primereact/dropdown"; // Import Dropdown
import { useExpense } from "../hooks/useExpense";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";
import { useExpenseCategory } from "../../expensecategories/hooks/useExpenseCategory";

/**
 * CategoryForm component that handles both creation and editing
 */
export const ExpenseForm = ({
  initialData,
  onSuccess,
  onCancel,
  mode = "create", // 'create' or 'edit'
}) => {
  const [description, setDescription] = useState(
    initialData?.description || ""
  );
  const [amount, setAmount] = useState(initialData?.amount || 0);
  const [selectedCategory, setSelectedCategory] = useState(null); // State for selected category
  const [categories, setCategories] = useState([]); // State for categories from API
  const { showGlobalToast } = useContext(GlobalToastContext);
  const { createExpense, getAllExpenses, isLoading } = useExpense();
  const { getAllCategories } = useExpenseCategory();

  useEffect(() => {
    // Fetch categories when the component mounts
    const fetchCategories = async () => {
      const response = await getAllCategories();
      if (response && response.categories) {
        setCategories(response.categories);
        // If in edit mode and initialData has a category, set it
        if (mode === "edit" && initialData?.categoryName) {
            const initialCategory = response.categories.find(
                cat => cat.name === initialData.categoryName
            );
            setSelectedCategory(initialCategory || null);
        }
      }
    };
    fetchCategories();
  }, [mode, initialData]);

  const handleSubmit = async (e) => {
    e.preventDefault();

    try {
      // Pass the selected category name to createExpense
      let response = await createExpense(
        description,
        amount,
        selectedCategory ? selectedCategory.name : null
      );
      showGlobalToast({
        severity: "success",
        summary: "Success",
        detail: `${response?.message}`,
        life: 3000,
      });
      setAmount(0);
      setDescription("");
      setSelectedCategory(null); // Reset selected category
      onSuccess?.();
    } catch (error) {
      showGlobalToast({
        severity: "error",
        summary: "Error",
        detail: `${error?.response?.data?.message}`,
        life: 3000,
      });
    }
  };

  return (
    <div className="w-full">
      <form onSubmit={handleSubmit}>
        <div className="mb-3">
          <label
            htmlFor="description"
            className="block text-900 font-medium mb-2"
          >
            Expense Description
          </label>
          <InputTextarea
            id="description"
            type="text"
            placeholder="Enter expense description"
            className="w-full mb-3"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            required
            autoResize
            rows={3}
          />
        </div>
        <div className="mb-3">
          <label htmlFor="amount" className="block text-900 font-medium mb-2">
            Expense Amount
          </label>
          <InputNumber
            id="amount"
            placeholder="Enter amount"
            className="w-full mb-3"
            value={amount}
            onChange={(e) => setAmount(e.value)}
            required
            min={0}
          />
        </div>
        <div className="mb-3">
          <label htmlFor="category" className="block text-900 font-medium mb-2">
            Expense Category
          </label>
          <Dropdown
            id="category"
            value={selectedCategory}
            options={categories}
            onChange={(e) => setSelectedCategory(e.value)}
            optionLabel="name" // Display category name in the dropdown
            placeholder="Select a Category"
            className="w-full mb-3"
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
              size="small"
            />
          )}
          <Button
            type="submit"
            label={mode === "edit" ? "Save Changes" : "Add Expense"}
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