import { apiClient } from "../../../utils/api/apiClient";

/**
 * Laboratory module API (server/lms, mounted under /lms). Every call is authenticated by the same HMS
 * session; the server decides what the signed-in account may do.
 */
export const lmsApi = {
    me: async () => (await apiClient.get("lms/me")).data,

    listOrders: async ({ orderNumber, patientRef, status, limit, skip } = {}) => {
        const params = {};
        if (orderNumber) params.orderNumber = orderNumber;
        if (patientRef) params.patientRef = patientRef;
        if (status) params.status = status;
        if (limit) params.limit = limit;
        if (skip) params.skip = skip;
        return (await apiClient.get("lms/orders", { params })).data.orders || [];
    },

    getOrder: async (transactionId) => (await apiClient.get(`lms/orders/${encodeURIComponent(transactionId)}`)).data.order,

    // Super Admin: re-examine recent HMS laboratory transactions and create any missing orders.
    reconcile: async (days = 7) => (await apiClient.post("lms/orders/reconcile", { days })).data,

    // Super Admin: backup monitoring and control.
    backupStatus: async () => (await apiClient.get("lms/backup/status")).data,
    runBackup: async () => (await apiClient.post("lms/backup/run", {})).data,
    restoreTest: async () => (await apiClient.post("lms/backup/restore-test", {})).data,
    restoreMissing: async () => (await apiClient.post("lms/backup/restore", { confirm: "RESTORE" })).data,

    audit: async (limit = 100) => (await apiClient.get("lms/audit", { params: { limit } })).data.entries || [],
};

export const errorText = (error, fallback = "Something went wrong") => error?.response?.data?.message || error?.message || fallback;
