import { apiClient } from '../../../utils/api/apiClient';

/**
 * Patient API service
 *
 * WHY THERE IS NO FIELD LIST HERE ANY MORE
 * These calls used to destructure an explicit set of fields and rebuild the payload from it. Anything
 * a caller sent that was not named in that list was dropped — no error, no warning, the value simply
 * never reached the server. It cost us CNIC and the card-holder fields, then the whole card block, then
 * the remembered payment method: three separate "it looks saved but isn't" bugs from one pattern.
 *
 * The payload is passed through now, minus a few keys that are client-side state. Adding a field to a
 * patient record needs no change here, which is the entire point.
 */

// Local form/table state that has no business on the wire.
const CLIENT_ONLY = ["_id", "_rev", "id"];

export const patientPayload = (formData, extra = {}) => {
    const out = { ...(formData || {}), ...extra };
    for (const key of CLIENT_ONLY) {
        if (!(key in extra)) delete out[key];
    }
    return out;
};

export const patientApi = {
    create: async (formData) => {
        const response = await apiClient.post('patients', patientPayload(formData));
        return response.data;
    },

    update: async (id, formData) => {
        const response = await apiClient.put('patients', patientPayload(formData, { id }));
        return response.data;
    },

    // `extra` carries the structured filters the server resolves index-side where it can:
    // { patientType, gender, district, startDate, endDate } — all optional, combinable with `filter`.
    getAll: async (page = 0, rows = 10, sortField, sortOrder, filter, extra = {}) => {
        const params = new URLSearchParams({ page, rows, sortField, sortOrder, filter: filter || "" });
        for (const [k, v] of Object.entries(extra || {})) if (v) params.set(k, v);
        const response = await apiClient.get(`patients?${params.toString()}`);
        return response.data;
    },

    // Instant exact lookup by printed patient ID (THQ-KH-AAA-0001 or P-000123) — one indexed hit, for QR/barcode scans.
    getByRef: async (ref) => {
        const response = await apiClient.get(`patients/by-ref/${encodeURIComponent(ref)}`);
        return response.data;
    },

    delete: async (patientId) => {
        const response = await apiClient.delete(`patient/${patientId}`);
        return response.data;
    }
};
