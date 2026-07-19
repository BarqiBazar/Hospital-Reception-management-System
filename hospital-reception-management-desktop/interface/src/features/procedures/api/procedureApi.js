import { apiClient } from '../../../utils/api/apiClient';

/** Procedure / surgery catalog API (name + fee + optional category). */
export const procedureApi = {
  // payload: { name, price, category, status }
  create: async (procedure) => (await apiClient.post('procedures', procedure)).data,
  update: async (id, procedure) => (await apiClient.put(`procedure/${id}`, procedure)).data,
  getAll: async (page = 0, rows = 10, sortField = 'name', sortOrder = 1, filter = '') =>
    (await apiClient.get(`procedures?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`)).data,
  delete: async (id) => (await apiClient.delete(`procedure/${id}`)).data,
};
