/**
 * Pure helpers for the Patient Registration laboratory picker (no React, no network).
 * Rows come from GET /lms/catalogue/registration: { id, name, code, price, group, subgroup, selectable, ... }.
 * Prices are display only here: the server prices every billed test again from Hospital Setup.
 */
export const UNGROUPED = "Not yet grouped";

/** Rows for the picker: the laboratory catalogue, or (if it could not be loaded) the Hospital Setup list, ungrouped. */
export const rowsOrFallback = (catalogueRows, settingsTests) => {
  if (Array.isArray(catalogueRows) && catalogueRows.length) return catalogueRows;
  return (settingsTests || []).map((t) => ({ id: t.id, name: t.name, code: "", price: Number(t.price) || 0, group: UNGROUPED, subgroup: "", selectable: true, configured: false }));
};

/**
 * The ids of EVERY orderable field of a field-priced row. This is the default when the receptionist picks the test: all of its
 * priced fields start ticked and she unticks what the doctor did not advise. [] for a test priced as a whole.
 */
export const allAttributeIds = (row) => (row && row.pricing === "attributes" && Array.isArray(row.attributes) ? row.attributes.map((a) => a.id) : []);

/** Search by name or code, then optional group / subgroup filter. */
export const filterRows = (rows, { query = "", group = "", subgroup = "" } = {}) => {
  const q = String(query).trim().toLowerCase();
  return rows.filter((r) => (!group || r.group === group) && (!subgroup || r.subgroup === subgroup) && (!q || `${r.name} ${r.code || ""}`.toLowerCase().includes(q)));
};

/** Group -> subgroup -> tests, sorted. A test with no subgroup sits under subgroup "" (shown as "General"). */
export const buildGroups = (rows) => {
  const groups = new Map();
  for (const r of rows) {
    if (!groups.has(r.group)) groups.set(r.group, new Map());
    const subs = groups.get(r.group);
    if (!subs.has(r.subgroup || "")) subs.set(r.subgroup || "", []);
    subs.get(r.subgroup || "").push(r);
  }
  return [...groups.entries()].sort(([a], [b]) => (a === UNGROUPED) - (b === UNGROUPED) || a.localeCompare(b)).map(([group, subs]) => ({
    group, count: [...subs.values()].reduce((n, l) => n + l.length, 0),
    subgroups: [...subs.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([subgroup, tests]) => ({ subgroup, tests: [...tests].sort((x, y) => x.name.localeCompare(y.name)) })),
  }));
};

export const groupNames = (rows) => [...new Set(rows.map((r) => r.group))].sort((a, b) => (a === UNGROUPED) - (b === UNGROUPED) || a.localeCompare(b));
export const subgroupNames = (rows, group) => [...new Set(rows.filter((r) => !group || r.group === group).map((r) => r.subgroup).filter(Boolean))].sort();

/** The selected tests joined with their group / subgroup, in selection order. Total uses the prices of the rows given. */
export const selectionSummary = (rows, selectedNames) => {
  const byName = new Map(rows.map((r) => [r.name, r]));
  const lines = (selectedNames || []).map((n) => byName.get(n)).filter(Boolean);
  return { lines, total: Math.round(lines.reduce((s, r) => s + (Number(r.price) || 0), 0) * 100) / 100 };
};
