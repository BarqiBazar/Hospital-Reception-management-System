import { Dialog } from "primereact/dialog";
import { Button } from "primereact/button";

export const DeletePatientDialog = ({
    visible,
    patient,
    onHide,
    onDelete,
    isLoading,
}) => {
    const footer = (
        <div>
            <Button
                severity="secondary"
                label="Cancel"
                icon="pi pi-times"
                onClick={onHide}
            />
            <Button
                severity="danger"
                label="Delete"
                icon="pi pi-check"
                onClick={onDelete}
                loading={isLoading}
            />
        </div>
    );

    return (
        <Dialog
            visible={visible}
            style={{ width: "450px" }}
            header="Confirm Deletion"
            modal
            footer={footer}
            onHide={onHide}
            draggable={false}
        >
            <p>
                Are you sure you want to delete the patient {" "}
                <strong>{patient?.name}</strong>?
            </p>
        </Dialog>
    );
};
