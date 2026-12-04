import React from 'react';
import { Button } from 'primereact/button';

export const AppointmentActions = ({ appointment, permissions, onAction }) => {
  const { isAdmin, canDelete } = permissions;
  const { appointmentStatus } = appointment;

  return (
    <div className="flex gap-2 items-center">
      {appointmentStatus !== 'completed' && isAdmin && (
        <Button
          icon="pi pi-calendar-plus"
          tooltip="Suggest Treatment"
          tooltipOptions={{ position: 'bottom' }}
          className="p-button-rounded p-button-outlined"
          onClick={() => onAction('treatment', appointment)}
        />
      )}

      {appointmentStatus === 'booked' && canDelete && (
        <Button
          icon="pi pi-trash"
          tooltip="Delete Appointment"
          tooltipOptions={{ position: 'left' }}
          className="p-button-rounded p-button-outlined"
          severity="danger"
          onClick={() => onAction('delete', appointment._id)}
        />
      )}

      {appointmentStatus === 'completed' && (
        <Button
          icon="pi pi-eye"
          tooltip="View"
          tooltipOptions={{ position: 'bottom' }}
          className="p-button-rounded p-button-outlined"
          onClick={() => onAction('view', appointment)}
        />
      )}
    </div>
  );
};
