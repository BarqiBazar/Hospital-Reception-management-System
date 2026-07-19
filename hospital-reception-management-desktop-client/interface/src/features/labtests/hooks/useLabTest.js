import { useState } from 'react';
import { labTestApi } from '../api/labTestApi';

/**
 * Hook for managing laboratory test catalog operations
 */
export const useLabTest = () => {
  const [isLoading, setIsLoading] = useState(false);

  const createLabTest = async (labTest) => {
    try {
      setIsLoading(true);
      return await labTestApi.create(labTest);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const updateLabTest = async (labTestId, labTest) => {
    try {
      setIsLoading(true);
      return await labTestApi.update(labTestId, labTest);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const deleteLabTest = async (labTestId) => {
    try {
      setIsLoading(true);
      return await labTestApi.delete(labTestId);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getAllLabTests = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "") => {
    try {
      setIsLoading(true);
      return await labTestApi.getAll(page, rows, sortField, sortOrder, filter);
    } catch (error) {
      console.log(error);
      return { labTests: [], totalLabTests: 0 };
    } finally {
      setIsLoading(false);
    }
  };

  return {
    createLabTest,
    updateLabTest,
    deleteLabTest,
    getAllLabTests,
    isLoading,
  };
};
