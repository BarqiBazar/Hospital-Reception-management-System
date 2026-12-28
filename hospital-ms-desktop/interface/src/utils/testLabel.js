/**
 * The display name of one billed laboratory test: just the name for a whole-test line, or "Name (Attr 1, Attr 2)" when the test was
 * billed by attribute (`fee.tests[i].attributes`, written by the server). When the Administrator's minimum price lifted the charge above
 * the selected attributes, " [min 40%]" says so on the slip. Display only; the price is the line's own `price`.
 */
export const testLabel = (t) => {
  const name = `${t?.name ?? ""}`;
  const attrs = Array.isArray(t?.attributes) ? t.attributes.map((a) => a && a.name).filter(Boolean) : [];
  const base = attrs.length ? `${name} (${attrs.join(", ")})` : name;
  return attrs.length && t?.pricing?.minimumApplied ? `${base} [min ${t.pricing.minPercent}%]` : base;
};
