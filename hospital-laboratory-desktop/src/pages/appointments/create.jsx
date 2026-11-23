import { useNavigate } from "react-router-dom";
import { AppointmentForm } from "../../features/appointments/components/AppointmentForm";

const CreateAppointmentPage = () => {
  const navigate = useNavigate();
  return (
    <div className="card p-4 shadow-2 border rounded-md w-full" style={{ minHeight: "calc(100vh - 120px)" }}>
      <div className="flex items-center justify-between mb-3">
        <div className="text-900 text-2xl font-bold">Book an Appointment</div>
        <button
          type="button"
          className="text-sm font-medium"
          style={{ color: "#2563eb" }}
          onClick={() => navigate("/appointments")}
        >
          <i className="pi pi-arrow-left mr-1" /> Back to list
        </button>
      </div>
      <hr className="mb-4" />
      {/* Automation: after booking + handing the slip, return to the appointments list. */}
      <AppointmentForm onSuccess={() => navigate("/appointments")} />
    </div>
  );
};

export default CreateAppointmentPage;
