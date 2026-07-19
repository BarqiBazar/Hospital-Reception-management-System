import { apiClient } from '../../../utils/api/apiClient';

/**
 * Category API service
 */
export const expenseApi = {
    create: async (description, amount, selectedCategory) => {
        const response = await apiClient.post('expenses', { description, amount, selectedCategory });
        return response.data;
    },

  getAll: async (filter) => {
  const q = filter && String(filter).trim().length > 0 ? `?filter=${encodeURIComponent(filter.trim())}` : "";
  const response = await apiClient.get(`expenses${q}`);
  return response.data;
},

    getAggregatedExpenses: async (period) => {
        const response = await apiClient.get('expenses/aggregated-expenses', {
            params: { period }
        })
        return response?.data

    }
};