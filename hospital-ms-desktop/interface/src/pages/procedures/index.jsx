import { ProcedureDataTable } from "../../features/procedures/components/ProcedureDataTable";
import { useAuth } from "../../hooks/useAuth";

const ProceduresIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <ProcedureDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export default ProceduresIndex;
