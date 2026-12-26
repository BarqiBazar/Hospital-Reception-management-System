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

    // Stock (batches)
    getStock: (params) => run(() => pharmacyApi.listStock(params)),
    createStock: (stock) => run(() => pharmacyApi.createStock(stock)),
    updateStock: (id, stock) => run(() => pharmacyApi.updateStock(id, stock)),
    setStockPurchase: (id, purchase) => run(() => pharmacyApi.setStockPurchase(id, purchase)),
    deleteStock: (id) => run(() => pharmacyApi.deleteStock(id)),

    // Dispense
    getDispenses: (params) => run(() => pharmacyApi.listDispenses(params)),
    createDispense: (dispense) => run(() => pharmacyApi.createDispense(dispense)),

    // Reports
    getStockSummary: (params) => run(() => pharmacyApi.stockSummary(params)),
    getDashboard: (params) => run(() => pharmacyApi.dashboard(params)),
  };
};
