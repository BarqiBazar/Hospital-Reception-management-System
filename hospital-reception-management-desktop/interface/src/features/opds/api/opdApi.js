import { apiClient } from '../../../utils/api/apiClient';

/**
 * OPD / department API service (government-hospital config, Phase 3)
 */
export const opdApi = {
  // `opd` payload: { name, kind, status }
  create: async (opd) => {
    const response = await apiClient.post('opds', opd);
    return response.data;
  },
  update: async (opdId, opd) => {
    const response = await apiClient.put(`opd/${opdId}`, opd);
    return response.data;
  },
  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
    const response = await apiClient.get(
      `opds?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  delete: async (opdId) => {
    const response = await apiClient.delete(`opd/${opdId}`);
    return response.data;
  },
};
