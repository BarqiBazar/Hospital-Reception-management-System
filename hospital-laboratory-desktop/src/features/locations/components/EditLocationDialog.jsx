import { Dialog } from "primereact/dialog";
import LocationForm from "./LocationForm";

export const EditLocationDialog = ({ visible, location, onHide, onSuccess }) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "40rem" }}
      breakpoints={{ "960px": "90vw" }}
      header="Edit Location"
      modal
      onHide={onHide}
      draggable={false}
    >
      <LocationForm
        mode="edit"
        initialData={location}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
