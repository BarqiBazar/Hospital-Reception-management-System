import { StaffForm } from "../../features/staff/components/StaffForm";

const CreateStaffPage = () => {
  return (
    <>
      <div className="card p-4 shadow-2 border-round mx-auto max-w-[70rem]">
        <div className="text-center mb-5">
          <div className="text-900 text-3xl font-bold mb-3">Add Staff</div>
        </div>
        <hr />
        <StaffForm />
      </div>
    </>
  );
};

export default CreateStaffPage;
