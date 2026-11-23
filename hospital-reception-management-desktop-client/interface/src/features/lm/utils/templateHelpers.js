/**
 * Pure helpers for the laboratory configuration screens (no React, no network). They contain no medical values:
 * only structure labels, formatting and small editing operations on template/test definitions.
 */
export const FIELD_TYPES = [
  { value: "numeric", label: "Whole number" },
  { value: "decimal", label: "Decimal number" },
  { value: "percentage", label: "Percentage" },
  { value: "text", label: "Text" },
  { value: "dropdown", label: "Dropdown (one choice)" },
  { value: "multiselect", label: "Multiple choice" },
  { value: "posneg", label: "Positive / negative" },
];
export const NUMERIC_TYPES = ["numeric", "decimal", "percentage"];
export const typeLabel = (t) => FIELD_TYPES.find((x) => x.value === t)?.label || t;
export const isNumericType = (t) => NUMERIC_TYPES.includes(t);

const upperCode = (s) => `${s || ""}`.trim().toUpperCase();

/** A new empty template section / field with a unique code. */
export const nextCode = (prefix, existing) => {
  const used = new Set(existing.map(upperCode));
  let n = existing.length + 1;
  while (used.has(`${prefix}${n}`)) n += 1;
  return `${prefix}${n}`;
};
export const newField = (existingCodes) => ({ code: nextCode("F", existingCodes), label: "", type: "text", required: true });
export const newSection = (existingCodes, fieldCodes) => ({ code: nextCode("S", existingCodes), title: "", fields: [newField(fieldCodes)] });

/** Every field code used in a definition. */
export const allFieldCodes = (definition) => (definition?.sections || []).flatMap((s) => s.fields.map((f) => f.code));
export const fieldsOf = (definition) => (definition?.sections || []).flatMap((s) => s.fields);

/** A short human text for one reference range, e.g. "male, 0-18 y: 1 - 2". */
export const rangeText = (r) => {
  if (!r) return "";
  const who = [r.gender && r.gender !== "any" ? r.gender : null,
    r.ageMinYears !== undefined || r.ageMaxYears !== undefined ? `${r.ageMinYears ?? 0}-${r.ageMaxYears ?? "up"} y` : null].filter(Boolean).join(", ");
  const val = r.low !== undefined && r.high !== undefined ? `${r.low} - ${r.high}` : r.low !== undefined ? `>= ${r.low}` : r.high !== undefined ? `<= ${r.high}` : "";
  return `${who ? `${who}: ` : ""}${[val, r.text].filter(Boolean).join(" ")}${r.provisional ? " (provisional)" : ""}`.trim();
};

/** Options typed one per line -> clean list (empty lines dropped, trimmed). */
export const parseOptions = (text) => `${text || ""}`.split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
export const optionsText = (list) => (Array.isArray(list) ? list.join("\n") : "");

/** "" -> undefined, otherwise a number (NaN stays NaN so the server reports it). */
export const numOrUndef = (v) => (v === "" || v === null || v === undefined ? undefined : Number(v));

/** Remove empty values so the request body only carries what the Super Admin actually entered. */
export const compactRange = (r) => {
  const out = { gender: r.gender || "any" };
  for (const k of ["ageMinYears", "ageMaxYears", "low", "high", "criticalLow", "criticalHigh"]) { const v = numOrUndef(r[k]); if (v !== undefined) out[k] = v; }
  if (`${r.text || ""}`.trim()) out.text = r.text.trim();
  if (r.provisional) out.provisional = true;
  if (`${r.basis || ""}`.trim()) out.basis = r.basis.trim();
  return out;
};

/** The sample-status words the technician sees. */
export const SAMPLE_STATUS = {
  collected: { label: "Collected", severity: "info" },
  received: { label: "Received", severity: "info" },
  processing: { label: "Processing", severity: "warning" },
  completed: { label: "Completed", severity: "success" },
  rejected: { label: "Rejected", severity: "danger" },
};
export const LINE_STATUS = {
  awaiting_sample: { label: "Awaiting sample", severity: "secondary" },
  partial_samples: { label: "Needs more samples", severity: "warning" },
  collected: SAMPLE_STATUS.collected, received: SAMPLE_STATUS.received, processing: SAMPLE_STATUS.processing, completed: SAMPLE_STATUS.completed,
};
/**
 * The ONE order-level status the technician sees (Lab Orders list and the order popup), worked out from the tests' own
 * sample progress so it uses exactly the words of the Samples page and never contradicts it: an order whose sample is
 * "Collected" says Collected, not a generic "In progress"/"Received". Cancelled in HMS wins over everything.
 * `order` is an order document ({ status, tests: [{ lineStatus }] }) or a results-search order ({ status, lines }).
 */
const SAMPLE_RANK = { collected: 1, received: 2, processing: 3, completed: 4 };
export const orderStatusInfo = (order) => {
  if (!order) return { label: "-", severity: "secondary" };
  if (order.status === "cancelled") return { label: "Cancelled in HMS", severity: "danger" };
  const statuses = (order.tests || order.lines || []).map((l) => l.lineStatus).filter(Boolean);
  if (!statuses.length) return order.status === "in_progress" ? { label: "In progress", severity: "warning" } : LINE_STATUS.awaiting_sample;
  if (statuses.every((s) => s === "awaiting_sample")) return LINE_STATUS.awaiting_sample;
  if (statuses.some((s) => !SAMPLE_RANK[s])) return { label: "Partly sampled", severity: "warning" };   // some tests have no (complete) sample yet
  const least = Object.keys(SAMPLE_RANK).find((k) => SAMPLE_RANK[k] === Math.min(...statuses.map((s) => SAMPLE_RANK[s])));
  return SAMPLE_STATUS[least];
};
export const CONFIG_STATUS = {
  configured: { label: "Configured", severity: "success" },
  inactive: { label: "Test inactive", severity: "warning" },
  not_configured: { label: "Needs configuration", severity: "danger" },
};
