import { Dialog } from "primereact/dialog";
import LabTestForm from "./LabTestForm";

export const EditLabTestDialog = ({ visible, labTest, onHide, onSuccess }) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "40rem" }}
      breakpoints={{ "960px": "90vw" }}
      header="Edit Lab Test"
      modal
      onHide={onHide}
      draggable={false}
    >
      <LabTestForm
        mode="edit"
        initialData={labTest}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
