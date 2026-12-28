import { useNavigate } from "react-router-dom";
import LocationForm from "../../features/locations/components/LocationForm";

const CreateLocationPage = () => {
  const navigate = useNavigate();
  return (
    <div className="card p-4 shadow-2 border-round mx-auto max-w-4xl">
      <div className="flex items-center justify-between mb-4">
        <div>
          <div className="text-900 text-2xl font-bold">Add Location</div>
          <small className="text-gray-500">Build top-down: District → Tehsil → Union Council → Village.</small>
        </div>
        <button type="button" className="text-sm font-medium" style={{ color: "#2563eb" }} onClick={() => navigate("/locations")}>
          <i className="pi pi-arrow-left mr-1" /> Back to list
        </button>
      </div>
      <hr className="mb-4" />
      <LocationForm onSuccess={() => navigate("/locations")} />
    </div>
  );
};

export default CreateLocationPage;
