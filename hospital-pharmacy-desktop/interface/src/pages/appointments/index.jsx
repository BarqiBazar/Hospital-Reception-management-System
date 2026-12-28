import { useNavigate } from "react-router-dom";
import { Button } from "primereact/button";
import ViewAppointments from "../../features/appointments/components/ViewAppointment/ViewAppointments";

const AppointmentsIndex = () => {
  const navigate = useNavigate();
  return (
    <div>
      <div className="flex items-center justify-between mb-3">
        <div className="text-xl font-bold text-gray-800">Appointments</div>
        <Button
          label="Book Appointment"
          icon="pi pi-calendar-plus"
          size="small"
          onClick={() => navigate("/appointment/create")}
        />
      </div>
      <ViewAppointments />
    </div>
  );
};

export default AppointmentsIndex;
