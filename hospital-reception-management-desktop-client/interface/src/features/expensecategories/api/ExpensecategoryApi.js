import { apiClient } from '../../../utils/api/apiClient';

/**
 * expensecategory API service
 */
export const expensecategoryApi = {
  create: async (categoryName) => {
    const response = await apiClient.post('expensecategories', { categoryName });
    return response.data;
  },

  update: async (categoryId, categoryName) => {
    const response = await apiClient.put(`expensecategory/${categoryId}`, { categoryName });
    return response.data;
  },

  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter, startDate = null, endDate = null) => {
    let url = `expensecategories?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`;

    if (startDate) url += `&startDate=${encodeURIComponent(startDate)}`;
    if (endDate) url += `&endDate=${encodeURIComponent(endDate)}`;

    const response = await apiClient.get(url);
    return response.data;
  },

  delete: async (categoryId) => {
    const response = await apiClient.delete(`expensecategory/${categoryId}`);
    return response.data;
  }
};