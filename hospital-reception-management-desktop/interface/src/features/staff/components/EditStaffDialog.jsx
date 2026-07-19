import { Dialog } from "primereact/dialog";
import { StaffForm } from "./StaffForm";

export const EditStaffDialog = ({
    visible,
    staff,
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
            style={{ width: "92rem" }}
            breakpoints={{ "1400px": "95vw" }}
            header="Edit Staff Details"
            modal
            maximizable
            onHide={onHide}
            draggable={false}
        >
            <StaffForm
                mode="edit"
                initialData={staff}
                onSuccess={handleSuccess}
                onCancel={onHide}
            />
        </Dialog>
    );
};
