import { Dialog } from "primereact/dialog";
import { PatientForm } from "./PatientForm";

export const EditPatientDialog = ({
    visible,
    patient,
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
            style={{ width: "550px" }}
            header="Edit Patient Details"
            modal
            onHide={onHide}
            draggable={false}
        >
            <PatientForm
                mode="edit"
                initialData={patient}
                onSuccess={handleSuccess}
                onCancel={onHide}
            />
        </Dialog>
    );
};
