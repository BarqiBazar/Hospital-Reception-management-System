/**
 * One date-time format for every laboratory screen ("22 Nov 2026, 04:58 am"): unambiguous (month as a word), no seconds,
 * and short enough to stay on one line in a table cell. Pure: no React, safe to unit-test.
 */
export const fmtDateTime = (iso, fallback = "-") => {
  if (!iso) return fallback;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return fallback;
  return d.toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", hour12: true });
};
