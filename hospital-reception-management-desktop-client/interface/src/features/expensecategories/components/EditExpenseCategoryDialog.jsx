import { Dialog } from "primereact/dialog";
import { ExpenseCategoryForm } from "./ExpenseCategoryForm";

export const EditExpenseCategoryDialog = ({
  visible,
  category,
  onHide,
  onSuccess,
}) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };
  return (
    <Dialog
      visible={visible}
      style={{ width: "450px" }}
      header="Edit Category"
      modal
      onHide={onHide}
      draggable={false}
    >
      <ExpenseCategoryForm
        mode="edit"
        initialData={category}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
