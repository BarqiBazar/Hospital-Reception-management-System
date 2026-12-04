import { useState } from 'react';
import { feeReportApi } from '../api/feeReportApi';

/**
 * What a FAILED report looks like.
 *
 * Two things here are deliberate and were both wrong before:
 *   • `failed` — a request that never arrived used to be indistinguishable from a quiet day, so a
 *     dashboard showing "Rs 0 collected · 0 visits" could mean the hospital took no money OR that the
 *     call errored. On the accountant's money screen those must never look alike.
 *   • `window: null` (was `{}`) — an empty object is TRUTHY, so `win ? formatDates(win) : ""` sailed
 *     straight past its own guard and rendered `NaN undefined – NaN undefined` as the date range.
 */
const EMPTY = {
  failed: true,
  window: null,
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
