import { useState, useEffect, useRef, useCallback } from 'react';

/**
 * useApiCache - Prevents multiple identical API calls and caches results
 * @param {string} cacheKey - Unique identifier for this cache
 * @param {Function} fetchFn - The API function to call
 * @param {Array} dependencies - Dependencies that trigger refetch
 * @param {number} cacheTimeout - Cache expiry time in milliseconds (default: 5 minutes)
 */
export const useApiCache = (cacheKey, fetchFn, dependencies = [], cacheTimeout = 5 * 60 * 1000) => {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState(null);
  
  // Use a ref to persist cache across re-renders
  const cacheRef = useRef(new Map());
  const lastFetchRef = useRef(null);
  const pendingRequestsRef = useRef(new Map());

  const getCacheKey = useCallback((args = []) => {
    return `${cacheKey}-${JSON.stringify(args)}`;
  }, [cacheKey]);

  const fetchData = useCallback(async (...args) => {
    const key = getCacheKey(args);
    
    // Check if there's already a pending request for this key
    if (pendingRequestsRef.current.has(key)) {
      return await pendingRequestsRef.current.get(key);
    }

    // Check cache first
    if (cacheRef.current.has(key)) {
      const cached = cacheRef.current.get(key);
      const isRecent = Date.now() - cached.timestamp < cacheTimeout;
      
      if (isRecent && cached.data) {
        setData(cached.data);
        setError(null);
        return cached.data;
      }
    }

    // Create and store the promise
    const requestPromise = (async () => {
      try {
        setLoading(true);
        setError(null);
        
        const result = await fetchFn(...args);
        
        // Cache the successful result
        cacheRef.current.set(key, {
          data: result,
          timestamp: Date.now()
        });
        
        setData(result);
        lastFetchRef.current = Date.now();
        return result;
        
      } catch (err) {
        setError(err);
        console.error(`Cache fetch error for ${key}:`, err);
        throw err;
      } finally {
        setLoading(false);
        // Remove from pending requests
        pendingRequestsRef.current.delete(key);
      }
    })();

    // Store the pending request
    pendingRequestsRef.current.set(key, requestPromise);
    
    return requestPromise;
  }, [cacheKey, fetchFn, cacheTimeout, getCacheKey]);

  // Auto-fetch on mount and dependency changes
  useEffect(() => {
    fetchData();
  }, dependencies);

  const invalidateCache = useCallback((specificKey = null) => {
    if (specificKey) {
      const key = getCacheKey([specificKey]);
      cacheRef.current.delete(key);
    } else {
      cacheRef.current.clear();
    }
  }, [getCacheKey]);

  const getCachedData = useCallback((args = []) => {
    const key = getCacheKey(args);
    const cached = cacheRef.current.get(key);
    
    if (cached && Date.now() - cached.timestamp < cacheTimeout) {
      return cached.data;
    }
    return null;
  }, [getCacheKey, cacheTimeout]);

  return {
    data,
    loading,
    error,
    refetch: fetchData,
    invalidateCache,
    getCachedData,
    isCached: !!data,
    lastFetch: lastFetchRef.current
  };
};

