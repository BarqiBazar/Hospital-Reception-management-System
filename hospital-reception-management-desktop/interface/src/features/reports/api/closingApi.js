import { apiClient } from '../../../utils/api/apiClient';

/**
 * Daily cash closing API — loads/saves the accountant's day-end reconciliation for a given day.
 * `date` is YYYY-MM-DD.
 */
export const closingApi = {
  getClosing: async (date) => {
    const response = await apiClient.get(`reports/closing?date=${encodeURIComponent(date)}`);
    return response.data; // { closing: {...} | null }
  },
  saveClosing: async (payload) => {
    const response = await apiClient.post('reports/closing', payload);
    return response.data; // { message, closing }
  },
};
