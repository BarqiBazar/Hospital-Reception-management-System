// src/hooks/useAppointment.js
import { useState, useMemo } from 'react';
import { createAppointmentService } from '../services/appointmentService';

/**
 * Hook for managing appointment operations — now backed by AppointmentService.
 * @param {Function} showToast - optional; a function (e.g. PrimeReact Toast.show) that the service will call for notifications.
 */
export const useAppointment = (showToast = null) => {
  const [isLoading, setIsLoading] = useState(false);

  // Memoize service so it isn't recreated on every render.
  const service = useMemo(() => createAppointmentService(showToast), [showToast]);

  const wrap = (fn) => async (...args) => {
    try {
      setIsLoading(true);
      const res = await fn(...args);
      return res;
    } catch (error) {
      // rethrow so callers can handle errors (UI dialogs, forms, etc.)
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  // CRUD
  const createAppointment = wrap(async (formData) => {
    return await service.createAppointment(formData);
  });

  const updateAppointment = wrap(async (id, formData) => {
    return await service.updateAppointment(id, formData);
  });

  const deleteAppointment = wrap(async (id) => {
    return await service.deleteAppointment(id);
  });

  const getAllAppointments = wrap(async (
    page = 0,
    rows = 10,
    sortField = null,
    sortOrder = null,
    filter = "",
    sortStatus = "bookedFirst",
    doctorId = undefined
  ) => {
    const params = { page, rows, sortField, sortOrder, filter, sortStatus, doctorId };
    return await service.getAllAppointments(params);
  });

  const getAppointmentsByDate = wrap(async (date) => {
    // service handles formatting; pass through
    return await service.getAppointmentsByDate(date);
  });

  const getAppointmentById = wrap(async (id) => {
    return await service.getAppointmentById(id);
  });

  const getAppointmentsByPatientId = wrap(async (patientId) => {
    return await service.getAppointmentsByPatientId(patientId);
  });


  return {
    isLoading,
    createAppointment,
    updateAppointment,
    deleteAppointment,
    getAllAppointments,
    getAppointmentsByDate,
    getAppointmentById,
    getAppointmentsByPatientId,
  };
};
