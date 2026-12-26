// src/hooks/useReports.js
import { useState } from "react";
import { reportApi } from "../api/reportApi";

export const useReports = () => {
    const [isLoading, setIsLoading] = useState(false);

    const getSalesSummary = async (params = {}) => {
        try {
            setIsLoading(true);
            return await reportApi.getSalesSummary(params);
        } finally {
            setIsLoading(false);
        }
    };

    const exportSalesSummary = async (params = {}, format = "pdf") => {
        try {
            setIsLoading(true);
            const blob = await reportApi.exportSalesSummary(params, format);
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            const ts = new Date().toISOString().split("T")[0];
            const ext = format === "excel" ? "xlsx" : format;
            link.download = `sales-summary-${ts}.${ext}`;
            document.body.appendChild(link);
            link.click();
            link.remove();
            window.URL.revokeObjectURL(url);
            return true;
        } finally {
            setIsLoading(false);
        }
    };

    // 🔥 New: Daily Inventory Ledger
    const getDailyInventoryLedger = async (params = {}) => {
        try {
            setIsLoading(true);
            return await reportApi.getDailyInventoryLedger(params);
        } finally {
            setIsLoading(false);
        }
    };

    const exportDailyInventoryLedger = async (params = {}, format = "excel") => {
        try {
            setIsLoading(true);
            const blob = await reportApi.exportDailyInventoryLedger(params, format);
            const url = window.URL.createObjectURL(blob);
            const link = document.createElement("a");
            link.href = url;
            const ts = new Date().toISOString().split("T")[0];
            const ext = format === "excel" ? "xlsx" : format;
            link.download = `daily-inventory-ledger-${ts}.${ext}`;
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
        // sales
        getSalesSummary,
        exportSalesSummary,
        // inventory ledger
        getDailyInventoryLedger,
        exportDailyInventoryLedger,
    };
};
