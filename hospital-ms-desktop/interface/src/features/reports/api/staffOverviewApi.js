import { apiClient } from '@/utils/api/apiClient';

/**
 * Medical Superintendent hospital overview API — staff presence/workload + OPD activity for a day.
 * `date` is YYYY-MM-DD (defaults to today on the server).
 */
export const staffOverviewApi = {
  get: async (date) => {
    const qs = date ? `?date=${encodeURIComponent(date)}` : "";
    const res = await apiClient.get(`reports/staff-overview${qs}`);
    return res.data;
  },
};
