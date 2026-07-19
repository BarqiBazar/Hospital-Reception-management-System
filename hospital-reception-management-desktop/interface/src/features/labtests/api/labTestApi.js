import { apiClient } from '../../../utils/api/apiClient';

/**
 * Laboratory test catalog API service (government-hospital config, Phase 3)
 */
export const labTestApi = {
  // `labTest` payload: { name, price, status }
  create: async (labTest) => {
    const response = await apiClient.post('labtests', labTest);
    return response.data;
  },
  update: async (labTestId, labTest) => {
    const response = await apiClient.put(`labtest/${labTestId}`, labTest);
    return response.data;
  },
  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
    const response = await apiClient.get(
      `labtests?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  delete: async (labTestId) => {
    const response = await apiClient.delete(`labtest/${labTestId}`);
    return response.data;
  },
};
