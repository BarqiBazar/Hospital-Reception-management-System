import { useState } from 'react';
import { visitCategoryApi } from '../api/visitCategoryApi';

/**
 * Hook for managing visit / billing category operations
 */
export const useVisitCategory = () => {
  const [isLoading, setIsLoading] = useState(false);

  const createVisitCategory = async (visitCategory) => {
    try {
      setIsLoading(true);
      return await visitCategoryApi.create(visitCategory);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const updateVisitCategory = async (visitCategoryId, visitCategory) => {
    try {
      setIsLoading(true);
      return await visitCategoryApi.update(visitCategoryId, visitCategory);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const deleteVisitCategory = async (visitCategoryId) => {
    try {
      setIsLoading(true);
      return await visitCategoryApi.delete(visitCategoryId);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getAllVisitCategories = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "") => {
    try {
      setIsLoading(true);
      return await visitCategoryApi.getAll(page, rows, sortField, sortOrder, filter);
    } catch (error) {
      console.log(error);
      return { visitCategories: [], totalVisitCategories: 0 };
    } finally {
      setIsLoading(false);
    }
  };

  return {
    createVisitCategory,
    updateVisitCategory,
    deleteVisitCategory,
    getAllVisitCategories,
    isLoading,
  };
};
