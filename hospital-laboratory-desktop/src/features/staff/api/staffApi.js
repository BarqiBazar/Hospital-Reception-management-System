import { apiClient } from '../../../utils/api/apiClient';

/**
 * Staff API service
 *
 * This used to rebuild the payload from an explicit field list, and anything not on that list was
 * dropped silently — which is how multi-desk access came to look saved but never was: the form
 * collected `allowedOpds`, the server stored `allowedOpds`, and this layer sent only `opdType`.
 *
 * The form's data is passed through now. Adding a field to a staff record needs no change here.
 */

// Local form/table state that has no business on the wire.
const CLIENT_ONLY = ["_id", "_rev", "id", "token", "lastLogin", "adminId", "createdAt", "updatedAt"];

export const staffPayload = (formData) => {
    const out = { ...(formData || {}) };
    for (const key of CLIENT_ONLY) delete out[key];
    // The desk(s) this user may register/collect under; `opdType` stays as the primary desk for
    // back-compat with accounts (and screens) that predate multi-desk.
    out.allowedOpds = Array.isArray(out.allowedOpds) ? out.allowedOpds : [];
    return out;
};

export const staffApi = {
    create: async (formData) => {
        const response = await apiClient.post('staff', staffPayload(formData));
        return response.data;
    },

    update: async (staffId, formData) => {
        const payload = staffPayload(formData);
        // An empty password on edit means "keep the current one" — sending "" would otherwise be a
        // change to a blank password.
        if (!payload.password) delete payload.password;
        const response = await apiClient.put(`staff/${staffId}`, payload);
        return response.data;
    },

    getAll: async () => {
        const response = await apiClient.get('staff');
        return response.data;
    },

    getAllRegisteredUsers: async () => {
        const res = await apiClient.get("staff/registered");
        // backend returns { users, count }
        return res?.data?.users || [];
    },
    delete: async (staffId) => {
        const response = await apiClient.delete(`staff/${staffId}`);
        return response.data;
    },
    login: async (credentials) => {
        const { username, password } = credentials
        const response = await apiClient.post('staff/login', { username, password })
        return response?.data

    }
};
