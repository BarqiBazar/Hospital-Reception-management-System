import { useState } from 'react';
import { feeReportApi } from '../api/feeReportApi';

const EMPTY = {
  window: {},
  totals: { revenue: 0, cash: 0, digital: 0, program: 0, visits: 0 },
  byCategory: [],
  byOpd: [],
  byReceptionist: [],
  byPaymentMethod: [],
};

/**
 * Hook for the revenue report / reconciliation data.
 */
export const useFeeReport = () => {
  const [isLoading, setIsLoading] = useState(false);

  const getFeeReport = async (startDate, endDate, params = {}) => {
    try {
      setIsLoading(true);
      return await feeReportApi.getFeeReport(startDate, endDate, params);
    } catch (error) {
      console.log(error);
      return EMPTY;
    } finally {
      setIsLoading(false);
    }
  };

  return { getFeeReport, isLoading };
};
