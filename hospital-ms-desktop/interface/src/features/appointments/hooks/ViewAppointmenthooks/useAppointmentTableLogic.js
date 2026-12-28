
// hooks/useAppointmentTableLogic.js
import { useCallback } from 'react';
import { appointmentHelpers } from '../utils/appointmentHelpers';

export const useAppointmentTableLogic = (staffMap, permissions, onAction) => {
  const createColumnTemplates = useCallback(() => {
    return {
      formatDate: (rowData) => appointmentHelpers.formatDate(rowData.appointmentDate),
      formatTime: (rowData) => appointmentHelpers.formatTime(rowData.appointmentTime),
      reasonTemplate: (rowData) => (
        <span>{appointmentHelpers.truncateReason(rowData.appointmentReason)}</span>
      ),
      doctorTemplate: (rowData) => (
        <Tag value={appointmentHelpers.getDoctorName(rowData, staffMap)} severity="info" />
      ),
      statusTemplate: (rowData) => (
        <Tag 
          value={rowData?.appointmentStatus?.toUpperCase()} 
          severity={appointmentHelpers.getStatusSeverity(rowData.appointmentStatus)} 
        />
      ),
      actionTemplate: (rowData) => (
        <AppointmentActions
          appointment={rowData}
          permissions={permissions}
          onAction={onAction}
        />
      )
    };
  }, [staffMap, permissions, onAction]);

  return {
    columnTemplates: createColumnTemplates()
  };
};