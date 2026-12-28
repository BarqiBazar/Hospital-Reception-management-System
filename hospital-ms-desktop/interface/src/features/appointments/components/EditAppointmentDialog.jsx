import { Dialog } from "primereact/dialog";
import { AppointmentForm } from "./AppointmentForm"; // Replace with your actual appointment form component

export const EditAppointmentDialog = ({
    visible,
    appointment,
    onHide,
    onSave,
}) => {
    const handleSave = (updatedAppointment) => {
        onSave?.(updatedAppointment); // Call onSave callback with updated appointment
        onHide(); // Close the dialog
    };

    return (
        <Dialog
            visible={visible}
            style={{ width: "100%", height: "100%", borderRadius: "12px" }}
            header="Edit Appointment Details"
            modal
            maximizable
            position="top"
            onHide={onHide}
            draggable={false}
        >
            <AppointmentForm
                mode="edit"
                initialData={appointment} // Pass initial appointment data
                onSave={handleSave} // Handle save action
                onCancel={onHide} // Handle cancel action
            />
        </Dialog>
    );
};
