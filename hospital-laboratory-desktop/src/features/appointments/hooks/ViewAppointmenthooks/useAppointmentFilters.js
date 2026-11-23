// hooks/useAppointmentFilters.js
import { useState, useCallback, useMemo } from 'react';
import { useDebounce } from '@/hooks/useDebounce';

export const useAppointmentFilters = () => {
  const [filters, setFilters] = useState({
    sortStatus: 'bookedFirst',
    doctorFilter: '*',
    globalFilterValue: '',
    first: 0,
    rows: 10,
    sortField: null,
    sortOrder: null,
  });

  const debouncedFilterValue = useDebounce(filters.globalFilterValue, 500);

  const updateFilter = useCallback((key, value) => {
    setFilters(prev => ({ ...prev, [key]: value }));
  }, []);

  const resetPagination = useCallback(() => {
    setFilters(prev => ({ ...prev, first: 0 }));
  }, []);

  const updateSort = useCallback((sortField, sortOrder) => {
    setFilters(prev => ({ ...prev, sortField, sortOrder }));
  }, []);

  const updatePagination = useCallback((first, rows) => {
    setFilters(prev => ({ ...prev, first, rows }));
  }, []);

  return {
    filters,
    debouncedFilterValue,
    updateFilter,
    resetPagination,
    updateSort,
    updatePagination,
    setFilters
  };
};