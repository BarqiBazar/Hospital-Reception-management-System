import { apiClient } from '../../../utils/api/apiClient';

/**
 * Patient flow analytics — visits, not rupees. Where patients arrive, what they arrive for, and when.
 */
export const patientFlowApi = {
  get: async (startDate, endDate, params = {}) => {
    const qs = new URLSearchParams({ startDate, endDate, ...params }).toString();
    const response = await apiClient.get(`reports/patient-flow?${qs}`);
    return response.data;
  },
};
