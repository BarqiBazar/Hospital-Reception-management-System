import { useState } from 'react';
import { opdApi } from '../api/opdApi';

/**
 * Hook for managing OPD / department operations
 */
export const useOpd = () => {
  const [isLoading, setIsLoading] = useState(false);

  const createOpd = async (opd) => {
    try {
      setIsLoading(true);
      return await opdApi.create(opd);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const updateOpd = async (opdId, opd) => {
    try {
      setIsLoading(true);
      return await opdApi.update(opdId, opd);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const deleteOpd = async (opdId) => {
    try {
      setIsLoading(true);
      return await opdApi.delete(opdId);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getAllOpds = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "") => {
    try {
      setIsLoading(true);
      return await opdApi.getAll(page, rows, sortField, sortOrder, filter);
    } catch (error) {
      console.log(error);
      return { opds: [], totalOpds: 0 };
    } finally {
      setIsLoading(false);
    }
  };

  return {
    createOpd,
    updateOpd,
    deleteOpd,
    getAllOpds,
    isLoading,
  };
};
