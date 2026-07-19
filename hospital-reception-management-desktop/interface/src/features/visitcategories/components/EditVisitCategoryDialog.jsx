import { Dialog } from "primereact/dialog";
import VisitCategoryForm from "./VisitCategoryForm";

export const EditVisitCategoryDialog = ({ visible, visitCategory, onHide, onSuccess }) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "40rem" }}
      breakpoints={{ "960px": "90vw" }}
      header="Edit Visit Category"
      modal
      onHide={onHide}
      draggable={false}
    >
      <VisitCategoryForm
        mode="edit"
        initialData={visitCategory}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
