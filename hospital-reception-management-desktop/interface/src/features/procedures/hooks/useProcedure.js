import { useState } from 'react';
import { procedureApi } from '../api/procedureApi';

/** Hook for the procedure / surgery catalog. */
export const useProcedure = () => {
  const [isLoading, setIsLoading] = useState(false);

  const createProcedure = async (procedure) => {
    try { setIsLoading(true); return await procedureApi.create(procedure); }
    finally { setIsLoading(false); }
  };
  const updateProcedure = async (id, procedure) => {
    try { setIsLoading(true); return await procedureApi.update(id, procedure); }
    finally { setIsLoading(false); }
  };
  const deleteProcedure = async (id) => {
    try { setIsLoading(true); return await procedureApi.delete(id); }
    finally { setIsLoading(false); }
  };
  const getAllProcedures = async (page = 0, rows = 10, sortField = 'name', sortOrder = 1, filter = '') => {
    try { setIsLoading(true); return await procedureApi.getAll(page, rows, sortField, sortOrder, filter); }
    catch (e) { console.log(e); return { procedures: [], totalProcedures: 0 }; }
    finally { setIsLoading(false); }
  };

  return { createProcedure, updateProcedure, deleteProcedure, getAllProcedures, isLoading };
};
