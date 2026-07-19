import { apiClient } from '../../../utils/api/apiClient';

/**
 * Staff API service
 */
export const staffApi = {
    create: async (formData) => {
        const { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory } = formData;
        const response = await apiClient.post('staff', { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory });
        return response.data;
    },

    update: async (staffId, formData) => {
        const { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory } = formData;
        const response = await apiClient.put(`staff/${staffId}`, { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory });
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