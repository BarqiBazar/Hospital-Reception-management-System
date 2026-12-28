import { DoctorDataTable } from "../../features/doctors/components/DoctorDataTable";
import { useAuth } from "../../hooks/useAuth";

const DoctorsIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <DoctorDataTable
        userPermissions={isAdmin ? {} : userPermissions} 
        userRole={userRole} // Pass role (admin/staff)
        isAdmin={isAdmin} // Pass admin flag 
      />
    </div>
  );
};

export default DoctorsIndex;
