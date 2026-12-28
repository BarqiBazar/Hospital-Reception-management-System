
// hooks/useAppointmentData.js
import { useState, useCallback, useEffect } from 'react';
import { useAppointment } from '@/features/appointments/hooks/useAppointment';

export const useAppointmentData = (showGlobalToast) => {
  const [appointments, setAppointments] = useState([]);
  const [appointmentsCount, setAppointmentsCount] = useState(0);
  const [loading, setLoading] = useState(false);
  
  const { getAllAppointments } = useAppointment();

  const loadAppointments = useCallback(async (
    page = 0,
    rowsPerPage = 10,
    sortField = null,
    sortOrder = null,
    filter = '',
    sortStatus = 'bookedFirst',
    doctorFilter = '*'
  ) => {
    try {
      setLoading(true);
      const response = await getAllAppointments(
        page, rowsPerPage, sortField, sortOrder, filter, sortStatus, doctorFilter
      );
      setAppointments(response?.appointments ?? []);
      setAppointmentsCount(response?.appointmentsCount ?? 0);
    } catch (error) {
      showGlobalToast?.({
        severity: 'error',
        summary: 'Error',
        detail: error?.response?.data?.message || 'Failed to load appointments',
      });
    } finally {
      setLoading(false);
    }
  }, [getAllAppointments, showGlobalToast]);

  return {
    appointments,
    appointmentsCount,
    loading,
    loadAppointments,
    setAppointments
  };
};