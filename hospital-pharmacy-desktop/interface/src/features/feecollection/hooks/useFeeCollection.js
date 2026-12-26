import { useState } from 'react';
import { feeCollectionApi } from '../api/feeCollectionApi';

/**
 * Hook for the OPD fee collection flow.
 */
export const useFeeCollection = () => {
  const [isLoading, setIsLoading] = useState(false);

  const collectFee = async (payload) => {
    try {
      setIsLoading(true);
      return await feeCollectionApi.create(payload);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getRecentFees = async (page = 0, rows = 10, sortField = 'createdAt', sortOrder = -1, filter = '') => {
    try {
      setIsLoading(true);
      return await feeCollectionApi.getAll(page, rows, sortField, sortOrder, filter);
    } catch (error) {
      console.log(error);
      return { transactions: [], totalTransactions: 0 };
    } finally {
      setIsLoading(false);
    }
  };

  const markReceived = async (id) => {
    try {
      return await feeCollectionApi.markReceived(id);
    } catch (error) {
      console.log(error);
      return null;
    }
  };

  return { collectFee, getRecentFees, markReceived, isLoading };
};
