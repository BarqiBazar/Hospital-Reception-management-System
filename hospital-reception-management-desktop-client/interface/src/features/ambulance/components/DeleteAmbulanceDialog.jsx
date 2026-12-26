import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";

/** Shared delete-confirmation dialog for vehicles and drivers. */
export const DeleteAmbulanceDialog = ({ visible, title, message, onHide, onDelete, isLoading }) => {
  const footer = (
    <div>
      <Button severity="secondary" label="Cancel" icon="pi pi-times" onClick={onHide} />
      <Button severity="danger" label="Delete" icon="pi pi-check" onClick={onDelete} loading={isLoading} />
    </div>
  );

  return (
    <Dialog visible={visible} style={{ width: "350px" }} header={title} modal footer={footer} onHide={onHide} draggable={false}>
      <p>{message}</p>
    </Dialog>
  );
};
