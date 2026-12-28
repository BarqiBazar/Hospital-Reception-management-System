import { Dialog } from "primereact/dialog";
import { Tag } from "primereact/tag";
import { StaffForm } from "./StaffForm";

const ROLE_LABEL = { admin: "Medical Superintendent", receptionist: "Receptionist", accountant: "Accountant" };

/**
 * Edit a staff account.
 *
 * The header names WHO is being edited: this dialog is reused for every row, and "Edit Staff Details"
 * alone gave no confirmation that the right person was open. The form is keyed on the account id so
 * switching rows re-seeds it rather than keeping the previous user's values.
 */
export const EditStaffDialog = ({ visible, staff, onHide, onSuccess }) => {
  const handleSuccess = () => {
    onSuccess?.();
    onHide();
  };

  return (
    <Dialog
      visible={visible}
      style={{ width: "96rem" }}
      breakpoints={{ "1600px": "96vw", "960px": "98vw" }}
      contentStyle={{ maxHeight: "78vh" }}
      header={
        <span className="flex items-center gap-2 flex-wrap">
          <i className="pi pi-user-edit" />
          <span>Edit {staff?.name || "user"}</span>
          {staff?.username ? <span className="text-sm font-normal text-gray-400">@{staff.username}</span> : null}
          {staff?.staffRole ? <Tag value={ROLE_LABEL[staff.staffRole] || staff.staffRole} severity="info" /> : null}
        </span>
      }
      modal
      maximizable
      onHide={onHide}
      draggable={false}
    >
      <StaffForm
        key={staff?._id || "new"}
        mode="edit"
        initialData={staff}
        onSuccess={handleSuccess}
        onCancel={onHide}
      />
    </Dialog>
  );
};
