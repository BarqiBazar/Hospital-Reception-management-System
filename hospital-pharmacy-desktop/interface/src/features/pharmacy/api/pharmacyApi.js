import { apiClient } from "@/utils/api/apiClient";

const qs = (params = {}) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

export const pharmacyApi = {
  // ---- Categories ----
  listCategories: async () => (await apiClient.get("pharmacy/categories")).data,
  createCategory: async (category) => (await apiClient.post("pharmacy/categories", category)).data,
  updateCategory: async (id, category) => (await apiClient.put(`pharmacy/category/${id}`, category)).data,
  deleteCategory: async (id) => (await apiClient.delete(`pharmacy/category/${id}`)).data,

  // ---- Products (medicines / injections) ----
  listProducts: async (params = {}) => (await apiClient.get(`pharmacy/products?${qs(params)}`)).data,
  createProduct: async (product) => (await apiClient.post("pharmacy/products", product)).data,
  updateProduct: async (id, product) => (await apiClient.put(`pharmacy/product/${id}`, product)).data,
  deleteProduct: async (id) => (await apiClient.delete(`pharmacy/product/${id}`)).data,

  // ---- Distributors (suppliers) ----
  listDistributors: async () => (await apiClient.get("pharmacy/distributors")).data,
  createDistributor: async (distributor) => (await apiClient.post("pharmacy/distributors", distributor)).data,
  updateDistributor: async (id, distributor) => (await apiClient.put(`pharmacy/distributor/${id}`, distributor)).data,
  deleteDistributor: async (id) => (await apiClient.delete(`pharmacy/distributor/${id}`)).data,
  addLedgerEntry: async (id, entry) => (await apiClient.post(`pharmacy/distributor/${id}/ledger`, entry)).data,

  // ---- Stock (batches) ----
  listStock: async (params = {}) => (await apiClient.get(`pharmacy/stock?${qs(params)}`)).data,
  createStock: async (stock) => (await apiClient.post("pharmacy/stock", stock)).data,
  updateStock: async (id, stock) => (await apiClient.put(`pharmacy/stock/${id}`, stock)).data,
  restockStock: async (id, payload) => (await apiClient.put(`pharmacy/stock/${id}/restock`, payload)).data,
  setStockPurchase: async (id, purchase) => (await apiClient.put(`pharmacy/stock/${id}/purchase`, purchase)).data,
  deleteStock: async (id) => (await apiClient.delete(`pharmacy/stock/${id}`)).data,
  stockHistory: async (id) => (await apiClient.get(`pharmacy/stock/${id}/history`)).data,
  scanBarcode: async (code) => (await apiClient.get(`pharmacy/stock/scan/${encodeURIComponent(code)}`)).data,

  // ---- Dispense (against a real, already-registered patient; no walk-ins) ----
  listDispenses: async (params = {}) => (await apiClient.get(`pharmacy/dispense?${qs(params)}`)).data,
  createDispense: async (dispense) => (await apiClient.post("pharmacy/dispense", dispense)).data,
  refundDispense: async (id, refund) => (await apiClient.post(`pharmacy/dispense/${id}/refund`, refund)).data,
  settleDispense: async (id, payment) => (await apiClient.put(`pharmacy/dispense/${id}/settle`, payment)).data,
  listRefunds: async (params = {}) => (await apiClient.get(`pharmacy/refunds?${qs(params)}`)).data,

  // ---- Reports ----
  stockSummary: async (params = {}) => (await apiClient.get(`pharmacy/reports/stock-summary?${qs(params)}`)).data,
  dashboard: async (params = {}) => (await apiClient.get(`pharmacy/reports/dashboard?${qs(params)}`)).data,
  expiryReport: async () => (await apiClient.get("pharmacy/reports/expiry")).data,
  lowStockReport: async () => (await apiClient.get("pharmacy/reports/low-stock")).data,
  valuationReport: async (params = {}) => (await apiClient.get(`pharmacy/reports/valuation?${qs(params)}`)).data,
  profitReport: async (params = {}) => (await apiClient.get(`pharmacy/reports/profit?${qs(params)}`)).data,

  // ---- Expenses (the pharmacy's own running costs) ----
  listExpenseCategories: async () => (await apiClient.get("pharmacy/expense-categories")).data,
  createExpenseCategory: async (category) => (await apiClient.post("pharmacy/expense-categories", category)).data,
  updateExpenseCategory: async (id, category) => (await apiClient.put(`pharmacy/expense-category/${id}`, category)).data,
  deleteExpenseCategory: async (id) => (await apiClient.delete(`pharmacy/expense-category/${id}`)).data,
  listExpenses: async (params = {}) => (await apiClient.get(`pharmacy/expenses?${qs(params)}`)).data,
  createExpense: async (expense) => (await apiClient.post("pharmacy/expenses", expense)).data,
  deleteExpense: async (id) => (await apiClient.delete(`pharmacy/expense/${id}`)).data,
};
