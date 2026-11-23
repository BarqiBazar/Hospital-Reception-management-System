// /features/appointments/hooks/useLazyDropdownLoader.js
import { useRef } from "react";

/**
 * useLazyDropdownLoader: generic debounced loader for dropdowns
 * - loadLazy({ e, index, fetchFn, rows, mapFn, setOptions, setFilters, extraFn, responseKey })
 */
export function useLazyDropdownLoader() {
  const debounceTimeoutRef = useRef(null);

  const loadLazy = async ({
    e,
    index,
    fetchFn,
    rows = 1000,
    mapFn,
    setOptions,
    setFilters,
    extraFn,
    responseKey,
  }) => {
    const filterValue = e?.filter ?? "";

    if (debounceTimeoutRef.current) {
      clearTimeout(debounceTimeoutRef.current);
    }

    debounceTimeoutRef.current = setTimeout(async () => {
      try {
        const response = await fetchFn(0, rows, "name", 1, filterValue);
        const arr = response?.[responseKey] ?? [];
        if (Array.isArray(arr) && arr.length > 0) {
          setOptions(arr.map(mapFn));
        } else {
          setOptions([]);
        }

        if (typeof setFilters === "function") {
          setFilters((prev) => ({ ...prev, [index]: filterValue }));
        }

        if (typeof extraFn === "function") {
          await extraFn();
        }
      } catch (err) {
        console.error(`Failed to load ${responseKey}`, err);
      }
    }, 400);
  };

  return { loadLazy };
}
