const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");

/**
 * THE CLIENT API LAYER MUST NOT SILENTLY DROP FIELDS.
 *
 * `patientApi` and `staffApi` used to destructure a fixed list of fields and rebuild the request from
 * it. Anything a caller sent that was not on that list vanished — no error, nothing in the console,
 * the value simply never reached the server. That single pattern produced three separate
 * "it looks saved but isn't" bugs: CNIC + card-holder, the card block, `allowedOpds` (multi-desk
 * access), and the remembered payment method.
 *
 * These are static checks on the built source, so they run with the server suite and need no browser.
 * They assert the shape of the fix rather than its behaviour: the payload is spread, not re-listed.
 */

const INTERFACE = path.resolve(__dirname, "..", "..", "interface", "src");
const read = (rel) => fs.readFileSync(path.join(INTERFACE, rel), "utf8");

const API_FILES = [
  { rel: "features/patients/api/patientApi.js", builder: "patientPayload" },
  { rel: "features/staff/api/staffApi.js", builder: "staffPayload" },
];

test("record APIs forward the whole payload instead of re-listing fields", () => {
  for (const { rel, builder } of API_FILES) {
    const src = read(rel);

    assert.match(
      src,
      new RegExp(`(export )?const ${builder}\\s*=`),
      `${rel} should build its request through ${builder}()`
    );
    // The fix: spread the caller's object.
    assert.match(
      src,
      /\{\s*\.\.\.\(?\s*formData/,
      `${rel} must spread the caller's data — re-listing fields is what dropped them`
    );
    // The regression: a long destructure of record fields, which is how fields got lost before.
    const destructures = [...src.matchAll(/const\s*\{([^}]*)\}\s*=\s*formData/g)];
    for (const m of destructures) {
      const names = m[1].split(",").map((s) => s.trim()).filter(Boolean);
      assert.ok(
        names.length <= 2,
        `${rel} destructures ${names.length} fields off formData (${names.join(", ")}). ` +
        `Anything not listed there is dropped silently — spread the payload instead.`
      );
    }
  }
});

test("the fields these bugs cost us are not filtered out anywhere", () => {
  // Each of these was, at some point, silently discarded on the way to the server.
  const mustSurvive = [
    "cnic", "cardNumber", "cardHolderName", "cardHolderRelation",
    "lastPaymentMethod", "lastPaymentRef", "allowedOpds",
  ];
  const combined = API_FILES.map(({ rel }) => read(rel)).join("\n");
  // A field may only appear in a DELETE list if it is genuinely client-only; none of these are.
  const clientOnlyBlocks = [...combined.matchAll(/CLIENT_ONLY\s*=\s*\[([^\]]*)\]/g)].map((m) => m[1]);
  for (const field of mustSurvive) {
    for (const block of clientOnlyBlocks) {
      assert.ok(
        !block.includes(`"${field}"`),
        `${field} is being stripped from the request — it belongs on the record`
      );
    }
  }
});

test("an empty password on staff edit means 'keep the current one'", () => {
  const src = read("features/staff/api/staffApi.js");
  assert.match(
    src,
    /if\s*\(!payload\.password\)\s*delete payload\.password/,
    "sending an empty password would otherwise overwrite the real one with a blank"
  );
});
