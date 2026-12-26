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

  // ---- Stock (batches) ----
  listStock: async (params = {}) => (await apiClient.get(`pharmacy/stock?${qs(params)}`)).data,
  createStock: async (stock) => (await apiClient.post("pharmacy/stock", stock)).data,
  updateStock: async (id, stock) => (await apiClient.put(`pharmacy/stock/${id}`, stock)).data,
  setStockPurchase: async (id, purchase) => (await apiClient.put(`pharmacy/stock/${id}/purchase`, purchase)).data,
  deleteStock: async (id) => (await apiClient.delete(`pharmacy/stock/${id}`)).data,

  // ---- Dispense (against a real, already-registered patient; no walk-ins) ----
  listDispenses: async (params = {}) => (await apiClient.get(`pharmacy/dispense?${qs(params)}`)).data,
  createDispense: async (dispense) => (await apiClient.post("pharmacy/dispense", dispense)).data,

  // ---- Reports ----
  stockSummary: async (params = {}) => (await apiClient.get(`pharmacy/reports/stock-summary?${qs(params)}`)).data,
  dashboard: async (params = {}) => (await apiClient.get(`pharmacy/reports/dashboard?${qs(params)}`)).data,
};
