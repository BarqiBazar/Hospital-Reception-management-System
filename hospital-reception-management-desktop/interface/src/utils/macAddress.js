import { apiClient } from './api/apiClient';

/**
 * Get Mac Address API service
 */
export const getMacAddressService = {
    getMacAddress: async () => {
        try {
            const response = await apiClient.get('/get-mac');
            return response.data; 
        } catch (error) {
            console.error('Error fetching MAC address:', error);
            throw error;
        }
    },
};
