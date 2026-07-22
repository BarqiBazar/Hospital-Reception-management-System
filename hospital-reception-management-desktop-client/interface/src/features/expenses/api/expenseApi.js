import { apiClient } from '../../../utils/api/apiClient';

/**
 * Category API service
 */
export const expenseApi = {
    create: async (description, amount, selectedCategory) => {
        const response = await apiClient.post('expenses', { description, amount, selectedCategory });
        return response.data;
    },

  getAll: async (filter, startDate = null, endDate = null) => {
  const params = new URLSearchParams();
  if (filter && String(filter).trim().length > 0) params.set("filter", filter.trim());
  if (startDate) params.set("startDate", startDate);
  if (endDate) params.set("endDate", endDate);
  const q = params.toString() ? `?${params.toString()}` : "";
  const response = await apiClient.get(`expenses${q}`);
  return response.data;
},

    update: async (id, { description, amount, selectedCategory }) => {
        const response = await apiClient.put(`expenses/${id}`, { description, amount, selectedCategory });
        return response.data;
    },

    remove: async (id) => {
        const response = await apiClient.delete(`expenses/${id}`);
        return response.data;
    },

    getAggregatedExpenses: async (period) => {
        const response = await apiClient.get('expenses/aggregated-expenses', {
            params: { period }
        })
        return response?.data

    }
};