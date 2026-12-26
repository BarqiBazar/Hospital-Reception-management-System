import { useCallback, useMemo, useRef, useEffect } from 'react';

export const usePerformanceOptimizations = () => {
  const requestIdRef = useRef();
  const timeoutRef = useRef();
  const throttleRef = useRef({});

  // Enhanced debounce with cleanup
  const useDebounceCallback = useCallback((callback, delay) => {
    const callbackRef = useRef(callback);
    
    useEffect(() => {
      callbackRef.current = callback;
    }, [callback]);

    return useCallback((...args) => {
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      timeoutRef.current = setTimeout(() => {
        callbackRef.current(...args);
      }, delay);
    }, [delay]);
  }, []);

  // Enhanced throttle with multiple instances
  const useThrottleCallback = useCallback((callback, delay, key = 'default') => {
    const callbackRef = useRef(callback);
    
    useEffect(() => {
      callbackRef.current = callback;
    }, [callback]);

    return useCallback((...args) => {
      const now = Date.now();
      const lastRun = throttleRef.current[key] || 0;
      
      if (now - lastRun >= delay) {
        throttleRef.current[key] = now;
        callbackRef.current(...args);
      }
    }, [delay, key]);
  }, []);

  // Batch multiple state updates
  const batchUpdates = useCallback((updates) => {
    if (requestIdRef.current) {
      cancelAnimationFrame(requestIdRef.current);
    }
    
    requestIdRef.current = requestAnimationFrame(() => {
      updates.forEach(update => {
        try {
          update();
        } catch (error) {
          console.error('Batch update error:', error);
        }
      });
    });
  }, []);

  // Memory cleanup
  useEffect(() => {
    return () => {
      if (requestIdRef.current) {
        cancelAnimationFrame(requestIdRef.current);
      }
      if (timeoutRef.current) {
        clearTimeout(timeoutRef.current);
      }
      throttleRef.current = {};
    };
  }, []);

  return {
    useDebounceCallback,
    useThrottleCallback,
    batchUpdates
  };
};

