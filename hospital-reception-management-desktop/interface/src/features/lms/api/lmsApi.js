import { apiClient } from "../../../utils/api/apiClient";

/**
 * Laboratory module API (server/lms, mounted under /lms). Every call is authenticated by the same HMS
 * session; the server decides what the signed-in account may do.
 */
const enc = encodeURIComponent;

export const lmsApi = {
    me: async () => (await apiClient.get("lms/me")).data,

    // ---- orders (received from HMS) ----
    listOrders: async ({ orderNumber, patientRef, status, limit, skip } = {}) => {
        const params = {};
        if (orderNumber) params.orderNumber = orderNumber;
        if (patientRef) params.patientRef = patientRef;
        if (status) params.status = status;
        if (limit) params.limit = limit;
        if (skip) params.skip = skip;
        return (await apiClient.get("lms/orders", { params })).data.orders || [];
    },
    getOrder: async (transactionId) => (await apiClient.get(`lms/orders/${enc(transactionId)}`)).data.order,
    orderDetail: async (transactionId) => (await apiClient.get(`lms/orders/${enc(transactionId)}/detail`)).data,

    // Super Admin: re-examine recent HMS laboratory transactions and create any missing orders.
    reconcile: async (days = 7) => (await apiClient.post("lms/orders/reconcile", { days })).data,

    // ---- samples ----
    registerSample: async (transactionId, body) => (await apiClient.post(`lms/orders/${enc(transactionId)}/samples`, body)).data.sample,
    listSamples: async ({ status, patientRef, orderNumber, limit } = {}) => {
        const params = {};
        if (status) params.status = status;
        if (patientRef) params.patientRef = patientRef;
        if (orderNumber) params.orderNumber = orderNumber;
        if (limit) params.limit = limit;
        return (await apiClient.get("lms/samples", { params })).data.samples || [];
    },
    sampleByBarcode: async (value) => (await apiClient.get(`lms/samples/by-barcode/${enc(value)}`)).data.sample,
    sampleLabel: async (sampleId) => (await apiClient.get(`lms/samples/${enc(sampleId)}/label`)).data.label,
    sampleAction: async (sampleId, action, body) => (await apiClient.post(`lms/samples/${enc(sampleId)}/${action}`, body || {})).data.sample,

    // ---- configuration (read: technician + Super Admin; change: Super Admin) ----
    config: {
        list: async (path) => (await apiClient.get(`lms/config/${path}`)).data,
        create: async (path, body) => (await apiClient.post(`lms/config/${path}`, body)).data,
        update: async (path, code, body) => (await apiClient.put(`lms/config/${path}/${enc(code)}`, body)).data,
        setActive: async (path, code, active) => (await apiClient.post(`lms/config/${path}/${enc(code)}/active`, { active })).data,
        templateStarters: async () => (await apiClient.get("lms/config/template-starters")).data.starters,
        templateFromStarter: async (body) => (await apiClient.post("lms/config/templates/from-starter", body)).data.template,
        templateVersion: async (code, n) => (await apiClient.get(`lms/config/templates/${enc(code)}/versions/${n}`)).data.version,
        label: async () => (await apiClient.get("lms/config/label")).data.label,
        saveLabel: async (body) => (await apiClient.put("lms/config/label", body)).data.label,
        catalogue: async () => (await apiClient.get("lms/config/catalogue")).data,
    },

    // ---- Super Admin: backup monitoring and control ----
    backupStatus: async () => (await apiClient.get("lms/backup/status")).data,
    runBackup: async () => (await apiClient.post("lms/backup/run", {})).data,
    restoreTest: async () => (await apiClient.post("lms/backup/restore-test", {})).data,
    restoreMissing: async () => (await apiClient.post("lms/backup/restore", { confirm: "RESTORE" })).data,

    audit: async (limit = 100) => (await apiClient.get("lms/audit", { params: { limit } })).data.entries || [],
};

export const errorText = (error, fallback = "Something went wrong") => error?.response?.data?.message || error?.message || fallback;
/** The field the server complained about (validation errors), for pointing at an input. */
export const errorField = (error) => error?.response?.data?.details?.field || null;
