import { OpdDataTable } from "../../features/opds/components/OpdDataTable";
import { useAuth } from "../../hooks/useAuth";

const OpdsIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <OpdDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export default OpdsIndex;
