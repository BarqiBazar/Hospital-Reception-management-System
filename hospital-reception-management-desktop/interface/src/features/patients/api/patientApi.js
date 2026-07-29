import { apiClient } from '../../../utils/api/apiClient';

/**
 * Patient API service
 */
export const patientApi = {
    // Keep these field lists in step with patient.controller.js — anything omitted here is silently
    // dropped, which is how CNIC and the card-holder fields were being lost on save.
    create: async (formData) => {
        const {
            patientName, patientPhone, fatherHusbandName, cnic, gender, age, dob, location,
            patientType, cardNumber, cardHolderName, cardHolderRelation,
        } = formData;
        const response = await apiClient.post('patients', {
            patientName, patientPhone, fatherHusbandName, cnic, gender, age, dob, location,
            patientType, cardNumber, cardHolderName, cardHolderRelation,
        });
        return response.data;
    },

    update: async (id, formData) => {
        const {
            patientName, patientPhone, fatherHusbandName, cnic, gender, age, dob, location,
            patientType, cardNumber, cardHolderName, cardHolderRelation,
        } = formData;
        const response = await apiClient.put('patients', {
            id, patientName, patientPhone, fatherHusbandName, cnic, gender, age, dob, location,
            patientType, cardNumber, cardHolderName, cardHolderRelation,
        });
        return response.data;
    },

    getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
        const response = await apiClient.get(
            `patients?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
        );
        return response.data;
    },

    // Instant exact lookup by printed patient ID (P-000123) — one indexed hit, for QR/barcode scans.
    getByRef: async (ref) => {
        const response = await apiClient.get(`patients/by-ref/${encodeURIComponent(ref)}`);
        return response.data;
    },

    delete: async (patientId) => {
        const response = await apiClient.delete(`patient/${patientId}`);
        return response.data;
    }
};