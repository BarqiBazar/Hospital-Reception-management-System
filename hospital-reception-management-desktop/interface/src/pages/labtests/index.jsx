import { LabTestDataTable } from "../../features/labtests/components/LabTestDataTable";
import { useAuth } from "../../hooks/useAuth";

const LabTestsIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <LabTestDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export default LabTestsIndex;
