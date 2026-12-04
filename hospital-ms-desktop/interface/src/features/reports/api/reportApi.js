// src/api/reportApi.js
import { apiClient } from "../../../utils/api/apiClient";

/**
 * Reports API service
 */
export const reportApi = {
    getSalesSummary: async (params = {}) => {
        const query = new URLSearchParams();
        if (params.startDate) query.set("startDate", params.startDate);
        if (params.endDate) query.set("endDate", params.endDate);
        if (params.createdBy) query.set("createdBy", params.createdBy);

        const res = await apiClient.get(`reports/sales/summary?${query.toString()}`);
        return res?.data;
    },

    exportSalesSummary: async (params = {}, format = "pdf") => {
        const query = new URLSearchParams();
        if (params.startDate) query.set("startDate", params.startDate);
        if (params.endDate) query.set("endDate", params.endDate);
        if (params.createdBy) query.set("createdBy", params.createdBy);

        const res = await apiClient.get(`reports/sales/summary/export/${format}?${query.toString()}`, {
            responseType: "blob",
        });
        return res?.data;
    },

    // New: Daily Inventory Ledger
    getDailyInventoryLedger: async (params = {}) => {
        const query = new URLSearchParams();
        if (params.startDate) query.set("startDate", params.startDate);
        if (params.endDate) query.set("endDate", params.endDate);
        if (params.search) query.set("search", params.search);
        if (params.staff) query.set("staff", params.staff);
        if (params.distributor) query.set("distributor", params.distributor);
        if (params.category) query.set("category", params.category);
        if (params.company) query.set("company", params.company);
        if (params.product) query.set("product", params.product);
        if (params.page != null) query.set("page", params.page);
        if (params.rows != null) query.set("rows", params.rows);

        const res = await apiClient.get(`reports/inventory/daily-ledger?${query.toString()}`);
        return res?.data;
    },

    exportDailyInventoryLedger: async (params = {}, format = "excel") => {
        const query = new URLSearchParams();
        if (params.startDate) query.set("startDate", params.startDate);
        if (params.endDate) query.set("endDate", params.endDate);
        if (params.search) query.set("search", params.search);
        if (params.staff) query.set("staff", params.staff);
        if (params.distributor) query.set("distributor", params.distributor);
        if (params.category) query.set("category", params.category);
        if (params.company) query.set("company", params.company);
        if (params.product) query.set("product", params.product);

        const res = await apiClient.get(`reports/inventory/daily-ledger/export/${format}?${query.toString()}`, {
            responseType: "blob",
        });
        return res?.data;
    },
};
