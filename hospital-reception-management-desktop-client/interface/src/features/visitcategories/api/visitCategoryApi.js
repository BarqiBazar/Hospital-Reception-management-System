import { apiClient } from '../../../utils/api/apiClient';

/**
 * Visit / billing category API service (government-hospital config, Phase 3)
 */
export const visitCategoryApi = {
  // `visitCategory` payload: { name, code, fee, status } (billingType is derived server-side)
  create: async (visitCategory) => {
    const response = await apiClient.post('visitcategories', visitCategory);
    return response.data;
  },
  update: async (visitCategoryId, visitCategory) => {
    const response = await apiClient.put(`visitcategory/${visitCategoryId}`, visitCategory);
    return response.data;
  },
  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
    const response = await apiClient.get(
      `visitcategories?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  delete: async (visitCategoryId) => {
    const response = await apiClient.delete(`visitcategory/${visitCategoryId}`);
    return response.data;
  },
};
