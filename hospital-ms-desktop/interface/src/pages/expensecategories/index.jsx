import { ExpenseCategoryDataTable } from "../../features/expensecategories/components/ExpenseCategoryDataTable";
import { useAuth } from "../../hooks/useAuth";

const ExpenseCategoriesIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <ExpenseCategoryDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole} // Pass role (admin/staff)
        isAdmin={isAdmin} // Pass admin flag 
      />
    </div>
  );
};

export default ExpenseCategoriesIndex;
