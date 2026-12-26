import { Dialog } from "primereact/dialog";
import OpdForm from "./OpdForm";

export const EditOpdDialog = ({ visible, opd, onHide, onSuccess }) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "40rem" }}
      breakpoints={{ "960px": "90vw" }}
      header="Edit OPD"
      modal
      onHide={onHide}
      draggable={false}
    >
      <OpdForm
        mode="edit"
        initialData={opd}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
