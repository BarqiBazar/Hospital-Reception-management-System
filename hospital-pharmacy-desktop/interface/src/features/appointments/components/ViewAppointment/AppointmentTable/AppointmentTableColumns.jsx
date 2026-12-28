import React from 'react';
import { Column } from 'primereact/column';
import { Tag } from 'primereact/tag';
import { Button } from 'primereact/button';

export const AppointmentTableColumns = ({
  staffMap,
  isAdmin,
  canDelete,
  onView,
  onDelete
}) => {
  const formatDate = (rowData) =>
    new Intl.DateTimeFormat('en-US', {
      year: 'numeric',
      month: 'long',
      day: 'numeric'
    }).format(new Date(rowData.appointmentDate));

  const formatTime = (rowData) => rowData.appointmentTime;

  const reasonBodyTemplate = (rowData) =>
    <span>{(rowData.appointmentReason || '').substring(0, 12)}...</span>;

  const doctorNameFor = (row) =>
    row?.referedDoctor?.name ||
    (row?.referedDoctor?._id && staffMap.get(row.referedDoctor._id)?.name) ||
    (typeof row?.referedDoctor === 'string' && staffMap.get(row.referedDoctor)?.name) ||
    row?.referedDoctor?._id ||
    '-';

  const createdByNameFor = (row) => {
    // Handle missing data
    if (!row?.createdBy) return '---';
    
    // Case 1: createdBy is a string ID (most common in your data)
    if (typeof row.createdBy === 'string') {
      // Try to look up in staffMap
      if (staffMap && staffMap instanceof Map && staffMap.size > 0) {
        const staff = staffMap.get(row.createdBy);
        if (staff?.name) return staff.name;
        if (staff?.username) return staff.username;
      }
      // If no match found, just return the ID as fallback
      return row.createdBy;
    }
    
    // Case 2: createdBy is an object with name
    if (typeof row.createdBy === 'object') {
      if (row.createdBy.name) return row.createdBy.name;
      if (row.createdBy.username) return row.createdBy.username;
      
      // Try looking up the _id in staffMap
      if (row.createdBy._id && staffMap instanceof Map) {
        const staff = staffMap.get(row.createdBy._id);
        if (staff?.name) return staff.name;
        if (staff?.username) return staff.username;
      }
    }
    
    // Final fallback
    return '---';
  };

  const DoctorCell = (row) => <Tag value={doctorNameFor(row)} severity="info" />;

  const CreatedByCell = (row) => <span>{createdByNameFor(row)}</span>;

  const StatusCell = (row) => (
    <Tag
      value={row?.appointmentStatus?.toUpperCase()}
      severity={row?.appointmentStatus === 'booked' ? 'primary' : 'success'}
    />
  );

  const ActionCell = (rowData) => (
    <div className="flex gap-2 items-center">
      {rowData.appointmentStatus === 'booked' && canDelete && (
        <Button
          icon="pi pi-trash"
          tooltip="Delete Appointment"
          tooltipOptions={{ position: 'left' }}
          className="p-button-rounded p-button-outlined p-ml-4 ml-2"
          severity="danger"
          onClick={() => onDelete(rowData?._id)}
        />
      )}

      {rowData.appointmentStatus === 'completed' && (
        <Button
          icon="pi pi-eye"
          tooltip="View"
          tooltipOptions={{ position: 'bottom' }}
          className="p-button-rounded p-button-outlined p-ml-4 ml-2"
          onClick={() => onView(rowData)}
        />
      )}
    </div>
  );

  return [
    <Column key="patient_ref" field="patient_ref" header="Patient ID" />,
    <Column key="patient_name" field="patient_name" header="Patient Name" />,
    <Column key="patient_phone" field="patient_phone" header="Patient Phone" />,
    <Column key="appointmentDate" field="appointmentDate" header="Appointment Date" body={formatDate} sortable />,
    <Column key="appointmentTime" field="appointmentTime" header="Appointment Time" body={formatTime} sortable />,
    <Column key="appointmentReason" field="appointmentReason" header="Reason" body={reasonBodyTemplate} />,
    <Column key="doctor" header="Doctor" body={DoctorCell} />,
    <Column key="createdBy" header="Created By" body={CreatedByCell} />,
    <Column key="status" field="appointmentStatus" body={StatusCell} header="Status" sortable />,
    <Column key="actions" header="Actions" body={ActionCell} />
  ];
};