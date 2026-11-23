import { apiClient } from '../../../utils/api/apiClient';

/**
 * Doctor API service
 */
export const doctorApi = {
  // `doctor` payload: { doctorName, specialization, doctorFee, status, schedule }
  create: async (doctor) => {
    const response = await apiClient.post('doctors', doctor);
    return response.data;
  },
  update: async (doctorId, doctor) => {
    const response = await apiClient.put(`doctor/${doctorId}`, doctor);
    return response.data;
  },

  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
    const response = await apiClient.get(
      `doctors?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },

  delete: async (doctorId) => {
    const response = await apiClient.delete(`doctor/${doctorId}`);
    return response.data;
  }
}