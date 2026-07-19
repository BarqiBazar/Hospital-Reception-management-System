import { apiClient } from '../../../utils/api/apiClient';

/**
 * Fee collection API (government-hospital model, Phase 6).
 * Records a fee-only transaction (no stock) and lists them for reprint.
 */
export const feeCollectionApi = {
  // payload: { patient_id, category, opd, doctor, fee:{base,tests[],discount,total}, paymentMethod, paymentStatus }
  create: async (payload) => {
    const response = await apiClient.post('transactions', payload);
    return response.data;
  },
  // Reuse the transactions list for reprint / recent fees.
  getAll: async (page = 0, rows = 10, sortField = 'createdAt', sortOrder = -1, filter = '') => {
    const response = await apiClient.get(
      `transactions?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  // Mark the collection as received / handed over (after the receipt is printed and Done is clicked).
  markReceived: async (id) => {
    const response = await apiClient.post(`transactions/${id}/received`, {});
    return response.data;
  },
};
