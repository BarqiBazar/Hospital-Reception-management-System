import { LocationDataTable } from "../../features/locations/components/LocationDataTable";
import { useAuth } from "../../hooks/useAuth";

const LocationsIndex = () => {
  const { userPermissions, userRole, isAdmin } = useAuth();
  return (
    <div className="max-w-7xl mx-auto">
      <LocationDataTable
        userPermissions={isAdmin ? {} : userPermissions}
        userRole={userRole}
        isAdmin={isAdmin}
      />
    </div>
  );
};

export default LocationsIndex;
