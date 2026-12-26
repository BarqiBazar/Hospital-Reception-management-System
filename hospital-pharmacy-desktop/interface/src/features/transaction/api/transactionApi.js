import { apiClient } from '../../../utils/api/apiClient';

/**
 * Patient API service
 */
export const transactionApi = {

    /**
     * One page of the ledger.
     * @param {object} [narrow] extra narrowing, each optional and applied DB-side where an index exists:
     *   category    desk code — "general" | "emergency" | "specialist" | "laboratory"
     *   patientType the patient category the visit was billed under ("Health Card", …)
     *   startDate / endDate  inclusive YYYY-MM-DD window
     */
    getAll: async (page = 0, rows = 10, sortField, sortOrder, filter, handover = "", narrow = {}) => {
        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('rows', String(rows));
        if (sortField != null) params.set('sortField', String(sortField));
        if (sortOrder != null) params.set('sortOrder', String(sortOrder));
        if (filter) params.set('filter', String(filter));
        if (handover) params.set('handover', String(handover));
        if (narrow.category) params.set('category', String(narrow.category));
        if (narrow.patientType) params.set('patientType', String(narrow.patientType));
        if (narrow.startDate) params.set('startDate', String(narrow.startDate));
        if (narrow.endDate) params.set('endDate', String(narrow.endDate));
        const response = await apiClient.get(`transactions?${params.toString()}`);
        return response.data;
    },
    getPendingTransactions: async () => {
        const response = await apiClient.get('transactions/pending')
        return response?.data
    },
    getByStatus: async (status, page = 0, rows = 10, sortField, sortOrder, filter) => {
        const params = new URLSearchParams();
        params.set('page', String(page));
        params.set('rows', String(rows));
        if (sortField != null) params.set('sortField', String(sortField));
        if (sortOrder != null) params.set('sortOrder', String(sortOrder));
        if (filter) params.set('filter', String(filter));
        const response = await apiClient.get(`transactions/status/${encodeURIComponent(status)}?${params.toString()}`);
        return response?.data;
    },
    getReport: async (opts = {}) => {
        const {
            createdBy,
            startDate,
            endDate,
            page = 0,
            rows = 10,
            sortField = 'createdAt',
            sortOrder = -1,
            filter = '',
        } = opts;

        const params = new URLSearchParams();
        if (createdBy) params.set('createdBy', String(createdBy));
        if (startDate) params.set('startDate', String(startDate)); // ISO date/datetime expected
        if (endDate) params.set('endDate', String(endDate));
        params.set('page', String(page));
        params.set('rows', String(rows));
        params.set('sortField', String(sortField));
        params.set('sortOrder', String(sortOrder));
        if (filter) params.set('filter', String(filter));

        const response = await apiClient.get(`transactions/report?${params.toString()}`);
        return response?.data;
    },
    getStatistics: async (queryParams) => {
        const { startDate, endDate } = queryParams
        const response = await apiClient.get('transactions/statistics', {
            params: { startDate, endDate },
        });
        return response?.data;
    },
    createTransaction: async (transactionDetails) => {
        const {
            patient_id,
            items,
            serviceFee,
            fee,
            subTotal,
            discount,
            grandTotal,
            paidAmount,
            change,
            orderNumber,
            procedures
        } = transactionDetails
        const response = await apiClient.post('transactions', {
            patient_id,
            items,
            serviceFee,
            fee,
            subTotal,
            discount,
            grandTotal,
            paidAmount,
            change,
            procedures,
            orderNumber
        })
        return response?.data
    },
    createPendingTransaction: async (transactionDetails) => {
        const { patient_id, items, procedures } = transactionDetails
        const response = await apiClient.post('transactions/pending', { patient_id, items, procedures })
        return response?.data
    },
    removePending: async (transactionId) => {
        const response = await apiClient.delete(`transactions/pending/${transactionId}`)
        return response?.data
    },
    delete: async (transactionId) => {
        const response = await apiClient.delete(`transactions/${transactionId}`);
        return response?.data;
    },

    // Void a recorded fee (correction) with a reason — excluded from revenue, kept for audit.
    voidTransaction: async (id, reason) => {
        const response = await apiClient.post(`transactions/${id}/void`, { reason });
        return response?.data;
    },

    // ---- Refunds (Accountant / MS / Super Admin only — enforced server-side) ----
    // Record a partial/full refund of the collected amount. Carries an idempotency key so a
    // retried/double-clicked refund can never pay out twice.
    createRefund: async (id, { amount, reason, method = "cash", paymentRef = "", clientRequestId } = {}) => {
        const response = await apiClient.post(`transactions/${id}/refunds`, { amount, reason, method, paymentRef, clientRequestId });
        return response?.data;
    },
    // Refund history + refundable headroom for one transaction.
    getRefunds: async (id) => {
        const response = await apiClient.get(`transactions/${id}/refunds`);
        return response?.data;
    },
    // Tenant-wide refund ledger over a date window (feeds financial reports).
    listRefunds: async ({ startDate, endDate, page = 0, rows = 50 } = {}) => {
        const params = new URLSearchParams();
        if (startDate) params.set('startDate', String(startDate));
        if (endDate) params.set('endDate', String(endDate));
        params.set('page', String(page));
        params.set('rows', String(rows));
        const response = await apiClient.get(`refunds?${params.toString()}`);
        return response?.data;
    },
    // Cancel a recorded refund (kept + stamped, never deleted).
    voidRefund: async (refundId, reason) => {
        const response = await apiClient.post(`refunds/${encodeURIComponent(refundId)}/void`, { reason });
        return response?.data;
    },

    /**
     * Get sales report with various filters
     */
    getSalesReport: async (params = {}) => {
        const queryParams = new URLSearchParams();

        if (params.startDate) queryParams.append('startDate', params.startDate);
        if (params.endDate) queryParams.append('endDate', params.endDate);
        if (params.createdBy) queryParams.append('createdBy', params.createdBy);
        if (params.productIds && params.productIds.length > 0) {
            params.productIds.forEach(id => queryParams.append('productIds', id));
        }
        if (params.reportType) queryParams.append('reportType', params.reportType);
        if (params.groupBy) queryParams.append('groupBy', params.groupBy);

        const response = await apiClient.get(`reports/sales-report?${queryParams.toString()}`);
        return response.data;
    },

    /**
     * Export sales report
     */
    exportSalesReport: async (params = {}, format = 'pdf') => {
        const queryParams = new URLSearchParams();

        if (params.startDate) queryParams.append('startDate', params.startDate);
        if (params.endDate) queryParams.append('endDate', params.endDate);
        if (params.createdBy) queryParams.append('createdBy', params.createdBy);
        if (params.productIds && params.productIds.length > 0) {
            params.productIds.forEach(id => queryParams.append('productIds', id));
        }
        if (params.reportType) queryParams.append('reportType', params.reportType);
        if (params.groupBy) queryParams.append('groupBy', params.groupBy);

        queryParams.append('format', format);

        const response = await apiClient.get(`reports/sales-report/export?${queryParams.toString()}`, {
            responseType: 'blob'
        });

        return response.data;
    },
};