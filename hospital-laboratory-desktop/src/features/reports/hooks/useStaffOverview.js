import { useState } from 'react';
import { staffOverviewApi } from '../api/staffOverviewApi';

export const useStaffOverview = () => {
  const [isLoading, setIsLoading] = useState(false);

  const getStaffOverview = async (date) => {
    try {
      setIsLoading(true);
      return await staffOverviewApi.get(date);
    } catch (e) {
      console.log(e);
      return null;
    } finally {
      setIsLoading(false);
    }
  };

  return { getStaffOverview, isLoading };
};
