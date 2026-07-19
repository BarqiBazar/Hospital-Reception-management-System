import { apiClient } from '../../../utils/api/apiClient';

/**
 * Government-hospital revenue report API (Phase 10).
 * Dates are YYYY-MM-DD; aggregates fee transactions by category/OPD/receptionist/method.
 */
export const feeReportApi = {
  getFeeReport: async (startDate, endDate, params = {}) => {
    const qs = new URLSearchParams({ startDate, endDate, ...params }).toString();
    const response = await apiClient.get(`reports/fees?${qs}`);
    return response.data;
  },
};
