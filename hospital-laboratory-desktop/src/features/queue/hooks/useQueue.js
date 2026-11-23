import { useState } from "react";
import { queueApi } from "../api/queueApi";

export const useQueue = () => {
  const [isLoading, setIsLoading] = useState(false);

  const getQueue = async (date, opd) => {
    try { setIsLoading(true); return await queueApi.getQueue(date, opd); }
    catch (e) { return null; }
    finally { setIsLoading(false); }
  };

  const setStatus = async (id, status) => queueApi.setStatus(id, status);

  return { getQueue, setStatus, isLoading };
};
