/** Pure helpers for the category tree (category -> subcategory -> subgroup, at most 3 levels). */
export const MAX_DEPTH = 3;

/** Orders categories as a tree (parents first, then by code) and returns each with its depth (1-3). */
export const flattenTree = (cats) => {
  const kids = new Map();
  for (const c of cats) { const k = c.parentCode || ""; kids.set(k, [...(kids.get(k) || []), c]); }
  const out = [];
  const walk = (parent, depth, seen) => {
    for (const c of [...(kids.get(parent) || [])].sort((a, b) => a.code.localeCompare(b.code))) {
      if (seen.has(c.code)) continue;                      // defensive: never loop on bad data
      out.push({ ...c, depth });
      walk(c.code, depth + 1, new Set([...seen, c.code]));
    }
  };
  walk("", 1, new Set());
  return out;
};

/** Codes of every category below `code`. */
export const descendantsOf = (code, cats) => cats.filter((c) => c.parentCode === code).flatMap((c) => [c.code, ...descendantsOf(c.code, cats)]);