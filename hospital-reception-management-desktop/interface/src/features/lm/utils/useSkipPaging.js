import { useCallback, useState } from "react";

/**
 * Page state for the laboratory lists that page the way Patients does (lazy table: first, rows per page, real server paging).
 * The server answers with `scanned` = how many records the page used up; the next page starts after them. `prev` remembers the earlier
 * starting points so "Previous" is exact. A jump (Last page, a new page size) starts from the matching position.
 *
 *   const { pg, onPage, reset } = useSkipPaging(meta);   // meta = { scanned } of the page on screen
 */
export const useSkipPaging = (meta) => {
  const [pg, setPg] = useState({ first: 0, rows: 10, skip: 0, prev: [] });
  const onPage = useCallback((e) => setPg((c) => {
    if (e.rows !== c.rows || e.first === 0) return { first: e.first === 0 ? 0 : e.first, rows: e.rows, skip: 0, prev: [] };
    if (e.first === c.first + c.rows) return { first: e.first, rows: c.rows, skip: c.skip + (meta.scanned || c.rows), prev: [...c.prev, c.skip] };
    if (e.first === c.first - c.rows && c.prev.length) return { first: e.first, rows: c.rows, skip: c.prev[c.prev.length - 1], prev: c.prev.slice(0, -1) };
    return { first: e.first, rows: c.rows, skip: e.first, prev: [] };
  }), [meta]);
  const reset = useCallback(() => setPg((c) => ({ first: 0, rows: c.rows, skip: 0, prev: [] })), []);
  return { pg, onPage, reset };
};
