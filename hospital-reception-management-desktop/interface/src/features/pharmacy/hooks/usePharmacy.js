import { useState } from "react";
import { pharmacyApi } from "../api/pharmacyApi";

/**
 * Hook for the Pharmacy module — categories, medicines, suppliers and stock. One hook for all four,
 * mirroring the shared `dbPharmacy` on the server (see server/designDocs/pharmacy.design.js).
 */
export const usePharmacy = () => {
  const [isLoading, setIsLoading] = useState(false);

  const run = async (fn) => {
    try {
      setIsLoading(true);
      return await fn();
    } finally {
      setIsLoading(false);
    }
  };

  return {
    isLoading,

    // Categories
    getCategories: () => run(() => pharmacyApi.listCategories()),
    createCategory: (category) => run(() => pharmacyApi.createCategory(category)),
    updateCategory: (id, category) => run(() => pharmacyApi.updateCategory(id, category)),
    deleteCategory: (id) => run(() => pharmacyApi.deleteCategory(id)),

    // Products (medicines / injections)
    getProducts: (params) => run(() => pharmacyApi.listProducts(params)),
    createProduct: (product) => run(() => pharmacyApi.createProduct(product)),
    updateProduct: (id, product) => run(() => pharmacyApi.updateProduct(id, product)),
    deleteProduct: (id) => run(() => pharmacyApi.deleteProduct(id)),

    // Distributors (suppliers)
    getDistributors: () => run(() => pharmacyApi.listDistributors()),
    createDistributor: (distributor) => run(() => pharmacyApi.createDistributor(distributor)),
    updateDistributor: (id, distributor) => run(() => pharmacyApi.updateDistributor(id, distributor)),
    deleteDistributor: (id) => run(() => pharmacyApi.deleteDistributor(id)),
    addLedgerEntry: (id, entry) => run(() => pharmacyApi.addLedgerEntry(id, entry)),

    // Stock (batches)
    getStock: (params) => run(() => pharmacyApi.listStock(params)),
    createStock: (stock) => run(() => pharmacyApi.createStock(stock)),
    updateStock: (id, stock) => run(() => pharmacyApi.updateStock(id, stock)),
    restockStock: (id, payload) => run(() => pharmacyApi.restockStock(id, payload)),
    setStockPurchase: (id, purchase) => run(() => pharmacyApi.setStockPurchase(id, purchase)),
    deleteStock: (id) => run(() => pharmacyApi.deleteStock(id)),
    getStockHistory: (id) => run(() => pharmacyApi.stockHistory(id)),
    scanBarcode: (code) => run(() => pharmacyApi.scanBarcode(code)),

    // Dispense
    getDispenses: (params) => run(() => pharmacyApi.listDispenses(params)),
    createDispense: (dispense) => run(() => pharmacyApi.createDispense(dispense)),
    refundDispense: (id, refund) => run(() => pharmacyApi.refundDispense(id, refund)),
    settleDispense: (id, payment) => run(() => pharmacyApi.settleDispense(id, payment)),
    getRefunds: (params) => run(() => pharmacyApi.listRefunds(params)),

    // Reports
    getStockSummary: (params) => run(() => pharmacyApi.stockSummary(params)),
    getDashboard: (params) => run(() => pharmacyApi.dashboard(params)),
    getExpiryReport: () => run(() => pharmacyApi.expiryReport()),
    getLowStockReport: () => run(() => pharmacyApi.lowStockReport()),
    getValuationReport: (params) => run(() => pharmacyApi.valuationReport(params)),
    getProfitReport: (params) => run(() => pharmacyApi.profitReport(params)),

    // Expenses (the pharmacy's own running costs)
    getExpenseCategories: () => run(() => pharmacyApi.listExpenseCategories()),
    createExpenseCategory: (category) => run(() => pharmacyApi.createExpenseCategory(category)),
    updateExpenseCategory: (id, category) => run(() => pharmacyApi.updateExpenseCategory(id, category)),
    deleteExpenseCategory: (id) => run(() => pharmacyApi.deleteExpenseCategory(id)),
    getExpenses: (params) => run(() => pharmacyApi.listExpenses(params)),
    createExpense: (expense) => run(() => pharmacyApi.createExpense(expense)),
    deleteExpense: (id) => run(() => pharmacyApi.deleteExpense(id)),
  };
};
