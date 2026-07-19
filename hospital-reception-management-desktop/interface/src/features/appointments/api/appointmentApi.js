// features/appointments/api/appointmentApi.js
import { apiClient } from '../../../utils/api/apiClient';

export const appointmentApi = {
    create: async (formData) => {
        const {
            patientId,
            appointmentDate,
            appointmentTime,
            appointmentReason,
            appointmentGapSetting,
            referedDoctor, // stays as OBJECT as you wanted earlier
        } = formData;

        const response = await apiClient.post('appointments', {
            patientId,
            appointmentDate,
            appointmentTime,
            appointmentReason,
            appointmentGapSetting,
            referedDoctor,
        });
        return response.data;
    },

    update: async (id, formData) => {
        const { medicines = [], doctorComment = "", procedures = [] } = formData || {};
        const response = await apiClient.put(`appointment/${id}`, { medicines, doctorComment, procedures });
        return response.data;
    },

    // 👇 UPDATED: add doctorId
    getAll: async (page = 0, rows = 10, sortField, sortOrder, filter, sortStatus, doctorId) => {
        const params = new URLSearchParams({
            page,
            rows,
            sortField,
            sortOrder,
            filter,
            sortStatus,
        });

        if (doctorId !== undefined && doctorId !== null) {
            params.set("doctorId", doctorId);
        }

        const response = await apiClient.get(`appointments?${params.toString()}`);
        return response.data;
    },

    getById: async (id) => {
        const response = await apiClient.get(`appointment/${id}`);
        return response.data;
    },

    getByPatientId: async (id) => {
        const response = await apiClient.get(`appointments/patient/${id}`);
        return response.data;
    },

    getByDate: async (date) => {
        const response = await apiClient.get(`appointments/date/${date}`);
        return response.data;
    },

    delete: async (id) => {
        const response = await apiClient.delete(`appointment/${id}`);
        return response.data;
    }
};
