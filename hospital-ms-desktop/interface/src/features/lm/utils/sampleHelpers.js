/**
 * Pure helpers for the technician's sample screens. The server enforces every rule; these only decide what the
 * screen OFFERS, so the technician is not shown a choice the server would refuse.
 */

/** Sample types a line already has a (non-rejected) sample of. */
export const coveredTypes = (line, samples) =>
  new Set(samples.filter((s) => s.status !== "rejected" && s.lineNos.includes(line.lineNo)).map((s) => s.sampleTypeCode));

/** Sample types a line still needs a sample for (empty when fully covered or when its test is not configured). */
export const missingTypes = (line, samples) => {
  if (!line.test || line.configStatus !== "configured") return [];
  const have = coveredTypes(line, samples);
  return line.test.sampleRequirements.map((r) => r.sampleTypeCode).filter((t) => !have.has(t));
};

/** Sample types that can serve ALL the chosen lines at once (the intersection of what each still needs). */
export const commonTypes = (lines, samples) => {
  if (!lines.length) return [];
  const sets = lines.map((l) => new Set(missingTypes(l, samples)));
  return [...sets[0]].filter((t) => sets.every((s) => s.has(t)));
};

/**
 * The tests to tick by default when an order opens: every test that still needs a sample and shares a sample type with the ones already
 * chosen (starting from the first such test), so a single order of one kind needs no ticking at all and Register is one click. Tests that
 * need a different sample type are left unticked (the technician registers them separately). Returns line numbers.
 */
export const defaultPick = (lines, samples, canRegister = true) => {
  if (!canRegister) return [];
  const chosen = [];
  for (const l of lines) {
    if (!isSelectable(l, samples)) continue;
    if (commonTypes([...chosen, l], samples).length) chosen.push(l);
  }
  return chosen.map((l) => l.lineNo);
};

/** A line the technician may tick for a new sample. */
export const isSelectable = (line, samples) => missingTypes(line, samples).length > 0;

/** Lines of a rejected sample that still wait for a replacement (the server marks them `needsRecollection`). */
export const linesNeedingReplacement = (sample, detailLines) =>
  detailLines.filter((l) => sample.lineNos.includes(l.lineNo) && l.needsRecollection).map((l) => l.lineNo);

/** The next actions for a sample, by status and permission. */
export const sampleActions = (sample, can) => {
  const edit = !!can.edit;
  const out = [];
  if (edit && sample.status === "collected") out.push("receive");
  if (edit && sample.status === "received") out.push("start");
  if (edit && sample.status === "processing") out.push("complete");
  if (edit && ["collected", "received", "processing"].includes(sample.status)) out.push("reject");
  return out;
};

export const ACTION_LABEL = { receive: "Receive", start: "Start processing", complete: "Mark completed", reject: "Reject…" };

/** What the scan box typed looks like: a sample barcode, or something else (treated as an order number). */
export const classifyScan = (text) => {
  const v = `${text || ""}`.trim();
  if (!v) return { kind: "empty", value: "" };
  const id = v.toUpperCase();   // typed by hand, case does not matter
  return /^L(?:-\d{6}-\d{4,}|\d{1,9})$/.test(id) ? { kind: "sample", value: id } : { kind: "order", value: v };
};
