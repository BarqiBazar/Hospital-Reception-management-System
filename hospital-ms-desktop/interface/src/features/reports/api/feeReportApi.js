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
  // Laboratory activity: per-test counts/amounts + lab totals; `params.test` narrows to one test.
  getLabReport: async (startDate, endDate, params = {}) => {
    const qs = new URLSearchParams({ startDate, endDate, ...params }).toString();
    const response = await apiClient.get(`reports/lab?${qs}`);
    return response.data;
  },
  // Per-department operational report: visits, unique patients, revenue/refunds/net, free & card
  // services, handover progress — optionally narrowed to one department (opd id).
  getDepartmentReport: async (startDate, endDate, params = {}) => {
    const qs = new URLSearchParams({ startDate, endDate, ...params }).toString();
    const response = await apiClient.get(`reports/departments?${qs}`);
    return response.data;
  },
};
