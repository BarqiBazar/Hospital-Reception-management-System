import { StaffForm } from "../../features/staff/components/StaffForm";

const CreateStaffPage = () => {
  return (
    <div className="w-full max-w-[90rem] mx-auto">
      <div className="mb-4 flex items-center gap-3">
        <span className="flex items-center justify-center h-11 w-11 rounded-xl shrink-0" style={{ background: "#2563eb", color: "#fff" }}>
          <i className="pi pi-user-plus" style={{ fontSize: "1.3rem" }} />
        </span>
        <div>
          <div className="text-2xl font-bold leading-tight">Add User</div>
          <div className="text-sm text-gray-500">Create a staff account — permissions are set automatically from the role.</div>
        </div>
      </div>
      <StaffForm />
    </div>
  );
};

export default CreateStaffPage;
