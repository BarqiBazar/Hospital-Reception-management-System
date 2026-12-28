/**
 * @module LM/Common/Text
 * Display-text helpers shared by the report settings and the report model.
 */

/**
 * Removes PLACEHOLDER-style brackets from a configured text: a text that is wrapped in square brackets ("[LAB1]") is shown as
 * "LAB1", and one unmatched leading "[" or trailing "]" is dropped. Brackets inside a text ("Fasting [8 h]") are real content and are
 * kept. Used ONLY for the configured header texts (hospital, laboratory, address, contact, footer); never for results, units,
 * reference ranges or test labels.
 */
/** True when the first "[" is closed by the very LAST character (so the whole text is one bracketed group). */
const wholeGroup = (s) => {
  if (s.length < 2 || s[0] !== "[" || s[s.length - 1] !== "]") return false;
  let depth = 0;
  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === "[") depth += 1;
    else if (s[i] === "]") { depth -= 1; if (depth === 0 && i < s.length - 1) return false; if (depth < 0) return false; }
  }
  return depth === 0;
};

const unwrapBrackets = (value) => {
  let s = value === undefined || value === null ? "" : String(value).trim();
  for (let i = 0; i < 4; i += 1) {
    const before = s;
    if (wholeGroup(s)) s = s.slice(1, -1).trim();
    else if (s.startsWith("[") && !s.includes("]")) s = s.slice(1).trim();
    else if (s.endsWith("]") && !s.includes("[")) s = s.slice(0, -1).trim();
    if (s === before) break;
  }
  return s;
};

module.exports = { unwrapBrackets };
