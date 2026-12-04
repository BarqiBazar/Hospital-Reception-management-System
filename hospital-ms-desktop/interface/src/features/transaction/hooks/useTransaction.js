import { useState } from 'react';
import { transactionApi } from '../api/transactionApi';

/**
 * Hook for managing transactions operations
 */
export const useTransaction = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Get all Transactions
     */
    const getAllTransactions = async (page = 0, rows = 10, sortField = "createdAt", sortOrder = 1, filter = "", handover = "", narrow = {}) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getAll(page, rows, sortField, sortOrder, filter, handover, narrow);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
  * Get Transactions by status (paid | pending | delete)
  */
    const getTransactionsByStatus = async (
        status,
        page = 0,
        rows = 10,
        sortField = 'createdAt',
        sortOrder = -1,
        filter = ''
    ) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getByStatus(status, page, rows, sortField, sortOrder, filter);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get all Pending Transactions
     */
    const getPendingTransactions = async () => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getPendingTransactions();
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Get statistics
    */
    const getStatistics = async (queryParams) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getStatistics(queryParams);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Get report by sub-user and precise date/time range
    * opts: { createdBy, startDate, endDate, page, rows, sortField, sortOrder, filter }
    */
    const getTransactionsReport = async (opts = {}) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getReport(opts);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Create Transaction
    */
    const createTransaction = async (transactionData) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.createTransaction(transactionData);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Create Pending Transaction
    */
    const createPendingTransaction = async (transactionData) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.createPendingTransaction(transactionData);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Create Pending Transaction
    */
    const removePendingTransaction = async (transactionId) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.removePending(transactionId);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Soft delete a non-pending transaction (marks status="delete")
     */
    const softDeleteTransaction = async (transactionId) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.delete(transactionId);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    const voidTransaction = async (transactionId, reason) => {
        try {
            setIsLoading(true);
            return await transactionApi.voidTransaction(transactionId, reason);
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Get sales report
    */
    const getSalesReport = async (params = {}) => {
        try {
            setIsLoading(true);
            const response = await transactionApi.getSalesReport(params);
            return response;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Export sales report
     */
    const exportSalesReport = async (params = {}, format = 'pdf') => {
        try {
            setIsLoading(true);
            const blob = await transactionApi.exportSalesReport(params, format);
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement('a');
            link.href = url;
            const ts = new Date().toISOString().split('T')[0];
            const ext = format === 'excel' ? 'xlsx' : format; // ✅ ensures .xlsx
            link.download = `sales-report-${ts}.${ext}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            return true;
        } finally {
            setIsLoading(false);
        }
    };

    return {
        isLoading,
        createTransaction,
        createPendingTransaction,
        getAllTransactions,
        getPendingTransactions,
        getStatistics,
        getTransactionsByStatus,
        getTransactionsReport,
        removePendingTransaction,
        softDeleteTransaction,
        voidTransaction,

        getSalesReport,
        exportSalesReport,
    };
};