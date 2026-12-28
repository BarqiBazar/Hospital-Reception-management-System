/**
 * What the laboratory search boxes accept: an ORDER NUMBER (T-123-2026, B-123, 123) or a PATIENT ID (P-000123, THQ-KH-ABM-6702).
 * Anything that looks like an order number filters by order; everything else is taken as a patient ID.
 */
export const classifyQuery = (text) => {
  const v = `${text || ""}`.trim();
  if (!v) return null;
  // An order number is T-123-2026 (or B-…), "T123" or just "123". A patient ID such as P-000123 or THQ-KH-ABM-6702 is never one.
  const isOrder = /^(?:[TB]-?)?\d+(?:-\d{4})?$/i.test(v);
  return isOrder ? { kind: "order", value: v } : { kind: "patient", value: v.toUpperCase() };
};

/** The paginator's record count when the server could not give a total (a filtered list): never promise more than we have seen. */
export const knownTotal = (total, first, loaded, rows) => (Number.isFinite(total) ? total : first + loaded + (loaded >= rows ? 1 : 0));
