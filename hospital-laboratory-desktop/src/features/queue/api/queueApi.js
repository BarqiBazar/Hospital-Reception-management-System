import { apiClient } from "@/utils/api/apiClient";

/** OPD patient queue API. The queue is derived from today's OPD fee transactions (their tokens). */
export const queueApi = {
  getQueue: async (date, opd) => {
    const p = new URLSearchParams();
    if (date) p.append("date", date);
    if (opd) p.append("opd", opd);
    return (await apiClient.get(`queue?${p.toString()}`)).data;
  },
  setStatus: async (id, status) => (await apiClient.post(`transactions/${id}/queue-status`, { status })).data,
};
