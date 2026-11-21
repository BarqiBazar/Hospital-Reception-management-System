/**
 * Quick result entry: defaults, typed "Other" values and moving between fields. Fixtures are fake.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { adjacentFieldCode, defaultsFor, firstEmptyFieldCode, isCustomValue, isDefaultValue, unchangedDefaults } from "../src/features/lm/utils/resultHelpers.js";

const fields = [{ code: "COLOUR", label: "Colour", type: "dropdown" }, { code: "MUCUS", label: "Mucus", type: "dropdown" }, { code: "HB", label: "Hb", type: "decimal" }, { code: "NOTE", label: "Note", type: "text" }];
const cfg = {
  COLOUR: { options: ["Brown", "Yellow", "Other"], allowCustom: true },
  MUCUS: { options: ["Absent", "Present"], defaultValue: "Absent" },
  HB: { unit: "g/dL" },
};

test("defaults come only from what the test configured, for the fields of this form", () => {
  assert.deepEqual(defaultsFor(fields, cfg), { MUCUS: "Absent" });
  assert.deepEqual(defaultsFor(fields, {}), {}, "no configuration, no defaults (nothing is invented)");
  assert.deepEqual(defaultsFor([{ code: "MUCUS" }], cfg), { MUCUS: "Absent" }, "a field that is not on the form (not ordered) gets no default");
  assert.deepEqual(defaultsFor(undefined, undefined), {});
});

test("a field 'still shows its default' only while the value equals it", () => {
  assert.equal(isDefaultValue(cfg.MUCUS, "Absent"), true);
  assert.equal(isDefaultValue(cfg.MUCUS, "Present"), false);
  assert.equal(isDefaultValue(cfg.COLOUR, "Brown"), false, "no default configured");
  assert.equal(isDefaultValue(undefined, "Absent"), false);
});

test("the review lists defaults that were left unchanged, with their labels", () => {
  assert.deepEqual(unchangedDefaults(fields, cfg, { MUCUS: "Absent", COLOUR: "Brown" }, { MUCUS: "Mucus" }).map((d) => [d.code, d.label, d.value]), [["MUCUS", "Mucus", "Absent"]]);
  assert.deepEqual(unchangedDefaults(fields, cfg, { MUCUS: "Present" }), [], "a changed value is not listed");
  assert.deepEqual(unchangedDefaults(fields, cfg, {}), [], "a cleared value is not listed");
});

test("a typed result is recognised as not one of the listed options", () => {
  assert.equal(isCustomValue(cfg.COLOUR, "Greenish brown"), true);
  assert.equal(isCustomValue(cfg.COLOUR, "Brown"), false);
  assert.equal(isCustomValue(cfg.COLOUR, ""), false);
  assert.equal(isCustomValue(cfg.COLOUR, undefined), false);
  assert.equal(isCustomValue(undefined, "x"), true);
});

test("moving between fields: next, previous, and the ends", () => {
  const codes = fields.map((f) => f.code);
  assert.equal(adjacentFieldCode(codes, "COLOUR"), "MUCUS");
  assert.equal(adjacentFieldCode(codes, "HB", true), "MUCUS");
  assert.equal(adjacentFieldCode(codes, "NOTE"), null, "nothing after the last field");
  assert.equal(adjacentFieldCode(codes, "COLOUR", true), null, "nothing before the first field");
  assert.equal(adjacentFieldCode(codes, "UNKNOWN"), null);
});

test("the cursor starts on the first empty field", () => {
  assert.equal(firstEmptyFieldCode(fields, {}), "COLOUR");
  assert.equal(firstEmptyFieldCode(fields, { COLOUR: "Brown", MUCUS: "Absent" }), "HB");
  assert.equal(firstEmptyFieldCode(fields, { COLOUR: "Brown", MUCUS: "Absent", HB: "13", NOTE: "x" }), null);
  assert.equal(firstEmptyFieldCode(fields, { COLOUR: "Brown", MUCUS: [] }), "MUCUS", "an empty selection counts as empty");
});

// ---- the Admin editor: stored settings <-> editor state <-> request ----
import { OPTION_SHORTCUTS, applyOptionShortcut, fromUiFieldConfig, toUiFieldConfig } from "../src/features/lm/utils/testConfigHelpers.js";

test("editor: allowCustom and the default round-trip through the editor state", () => {
  const stored = { options: ["Absent", "Present"], allowCustom: true, defaultValue: "Absent" };
  const ui = toUiFieldConfig(stored);
  assert.equal(ui.allowCustom, true);
  assert.equal(ui.defaultValue, "Absent");
  assert.deepEqual(fromUiFieldConfig({ code: "M", type: "dropdown" }, ui), stored);
});

test("editor: a default that is no longer one of the options is dropped, never sent", () => {
  const ui = { ...toUiFieldConfig({}), optionsText: "Yes\nNo", defaultValue: "Maybe" };
  assert.deepEqual(fromUiFieldConfig({ code: "M", type: "dropdown" }, ui), { options: ["Yes", "No"] });
  assert.deepEqual(fromUiFieldConfig({ code: "M", type: "dropdown" }, { ...ui, defaultValue: "no" }), { options: ["Yes", "No"], defaultValue: "No" }, "matched to the listed spelling");
});

test("editor: nothing is invented: no typed-result flag and no default unless chosen, and not for other field types", () => {
  assert.deepEqual(fromUiFieldConfig({ code: "M", type: "dropdown" }, { ...toUiFieldConfig({}), optionsText: "A\nB" }), { options: ["A", "B"] });
  assert.deepEqual(fromUiFieldConfig({ code: "T", type: "text" }, { ...toUiFieldConfig({}), allowCustom: true, defaultValue: "x" }), {});
  assert.deepEqual(fromUiFieldConfig({ code: "N", type: "decimal" }, { ...toUiFieldConfig({}), defaultValue: "5", allowCustom: true }), {});
  assert.deepEqual(fromUiFieldConfig({ code: "P", type: "posneg" }, { ...toUiFieldConfig({}), defaultValue: "negative" }), { defaultValue: "negative" });
  assert.deepEqual(fromUiFieldConfig({ code: "P", type: "posneg" }, { ...toUiFieldConfig({}), defaultValue: "maybe" }), {});
});

test("editor: option shortcuts only fill the list (the Super Admin can edit it) and each list has distinct entries", () => {
  for (const s of OPTION_SHORTCUTS) {
    assert.equal(new Set(s.options.map((o) => o.toLowerCase())).size, s.options.length, s.key);
    assert.equal(applyOptionShortcut(s.key), s.options.join("\n"));
  }
  assert.equal(applyOptionShortcut("nope"), "");
});
