import { VisitCategoryDataTable } from "../../features/visitcategories/components/VisitCategoryDataTable";
import { useAuth } from "../../hooks/useAuth";

const VisitCategoriesIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <VisitCategoryDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export default VisitCategoriesIndex;
