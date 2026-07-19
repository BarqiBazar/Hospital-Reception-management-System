import { Dialog } from "primereact/dialog";
import { useState, useEffect } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";

import { useAppointment } from "@/features/appointments/hooks/useAppointment";

export const ViewAppointmentsDialog = ({ visible, patient, onHide }) => {
  const { getAppointmentById } = useAppointment();
  const [appointments, setAppointments] = useState([]);
  const [loading, setLoading] = useState(false);

  const fetchAppointments = async () => {
    if (patient && visible) {
      setLoading(true);
      try {
        const results = await Promise.all(
          patient?.appointments?.map((appointment) => 
            getAppointmentById(appointment?._id)
          )
        );
        setAppointments(results);
      } catch (error) {
        console.error("Failed to fetch appointments:", error);
      } finally {
        setLoading(false);
      }
    }
  };

  useEffect(() => {
    if (visible) {
      fetchAppointments();
    }
  }, [visible, patient]); // Trigger fetching when `visible` or `patient` changes

    /**
   * Format date
   *
   */
    const formatDate = (rowData) => {
        return new Intl.DateTimeFormat("en-US", {
          year: "numeric",
          month: "long",
          day: "numeric",
        }).format(new Date(rowData?.appointmentDate));
      };
    
      /**
       * Status body template
       * @param {*} rowData
       *
       */
      const statusBodyTemplate = (rowData) => {
        return (
          <Tag
            value={rowData?.appointmentStatus.toUpperCase()}
            severity={
              rowData?.appointmentStatus === "booked" ? "primary" : "success"
            }
          ></Tag>
        );
      };

      const doctorCommentsBody = (rowData)=>{
        return (
            rowData?.doctorComments ? rowData?.doctorComments : 'Pending...'
        )
      }
    

  return (
    <Dialog
      visible={visible}
      style={{ width: "80rem" }}
      header={`Appointment Details of ${patient?.patient_id} | ${patient?.name}`}
      modal
      position="top"
      onHide={onHide}
      draggable={false}
    >
      {loading ? (
        <p>Loading appointments...</p>
      ) : appointments?.length > 0 ? (
        <DataTable value={appointments} showGridlines>
          <Column field="appointmentDate" body={formatDate} header="Date" />
          <Column field="appointmentTime" header="Time" />
          <Column field="appointmentReason" header="Reason" />
          <Column field="appointmentStatus" body={statusBodyTemplate} header="Status" />
          <Column field="doctorComments" body={doctorCommentsBody} header="Comments" />
        </DataTable>
      ) : (
        <p>No appointments found.</p>
      )}
    </Dialog>
  );
};
