
// hooks/useAppointmentActions.js
import { useState, useCallback } from 'react';
import { useAppointment } from '@/features/appointments/hooks/useAppointment';

export const useAppointmentActions = (showGlobalToast, onRefresh) => {
  const [selectedAppointment, setSelectedAppointment] = useState(null);
  const [appointmentToDelete, setAppointmentToDelete] = useState(null);
  
  const { updateAppointment, deleteAppointment, getAppointmentsByPatientId } = useAppointment();

  const handleUpdate = useCallback(async (appointmentId, updatedData) => {
    try {
      await updateAppointment(appointmentId, updatedData);
      showGlobalToast?.({
        severity: 'success',
        summary: 'Success',
        detail: 'Appointment updated successfully'
      });
      onRefresh?.();
    } catch (error) {
      console.error('Update failed:', error);
      showGlobalToast?.({
        severity: 'error',
        summary: 'Error',
        detail: 'Failed to update appointment'
      });
    }
  }, [updateAppointment, showGlobalToast, onRefresh]);

  const handleDelete = useCallback(async (appointmentId) => {
    try {
      const response = await deleteAppointment(appointmentId);
      showGlobalToast?.({
        severity: 'success',
        summary: 'Success',
        detail: response?.message || 'Appointment deleted successfully',
        life: 3000,
      });
      onRefresh?.();
      setAppointmentToDelete(null);
    } catch (error) {
      showGlobalToast?.({
        severity: 'warn',
        summary: 'Warning',
        detail: error?.response?.data?.message || 'Failed to delete appointment',
        life: 3000,
      });
      setAppointmentToDelete(null);
    }
  }, [deleteAppointment, showGlobalToast, onRefresh]);

  const loadPatientAppointments = useCallback(async (patientId) => {
    try {
      return await getAppointmentsByPatientId(patientId);
    } catch (error) {
      console.error('Failed to load patient appointments:', error);
      return [];
    }
  }, [getAppointmentsByPatientId]);

  return {
    selectedAppointment,
    setSelectedAppointment,
    appointmentToDelete,
    setAppointmentToDelete,
    handleUpdate,
    handleDelete,
    loadPatientAppointments
  };
};