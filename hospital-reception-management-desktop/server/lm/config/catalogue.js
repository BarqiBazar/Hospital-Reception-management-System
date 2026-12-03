/**
 * @module LM/Config/Catalogue
 * The bridge to HMS Hospital Setup. The lab catalogue and its PRICES live in `settings.labTests` (edited only by
 * the Super Admin in Hospital Setup). LM only READS it, here, and never stores or writes a price. This view tells
 * the Super Admin which billed tests still need laboratory configuration.
 */

/** @param {(hospitalId:string)=>Promise<Array<{id:string,name:string,price:number}>>} fetchCatalogue */
const { LmError } = require("../common/errors");
const { sumPrices } = require("./fieldPriceSplit");
const { withoutCommentPrices } = require("./common");

const MAX_PRICE = 10000000;
const hasFieldPrices = (t) => !!t.fieldPrices && typeof t.fieldPrices === "object" && Object.keys(withoutCommentPrices(t.fieldPrices)).length > 0;

/** Shared price check. A price of exactly 0 needs the caller to say so explicitly (`confirmZero: true`). */
const checkPrice = (price, confirmZero) => {
  const value = typeof price === "string" && price.trim() !== "" ? Number(price) : price;
  if (typeof value !== "number" || !Number.isFinite(value) || value < 0 || value > MAX_PRICE) throw new LmError("LMS_VALIDATION", `Enter a price from 0 to ${MAX_PRICE}.`, 400, { field: "price" });
  const rounded = Math.round(value * 100) / 100;
  if (rounded === 0 && confirmZero !== true) throw new LmError("LMS_ZERO_PRICE", "A price of 0 makes this test free. Confirm it explicitly to save it.", 400, { field: "price" });
  return rounded;
};

const createCatalogueService = ({ fetchCatalogue, tests, updatePrice, addItem, removeItem, audit }) => {
  /** Super Admin: add a new billable test (name + price) to Hospital Setup. */
  const addTest = async ({ hospitalId, user, name, price, confirmZero }) => {
    const n = typeof name === "string" ? name.trim().replace(/\s+/g, " ") : "";
    if (n.length < 2 || n.length > 120) throw new LmError("LMS_VALIDATION", "Enter the test name (2 to 120 characters).", 400, { field: "name" });
    const rounded = checkPrice(price, confirmZero);
    if (!addItem) throw new LmError("LMS_UNAVAILABLE", "Adding tests is not available.", 503);
    const r = await addItem(hospitalId, n, rounded);
    if (audit) await audit.record({ hospitalId, user, action: "catalogue.add", target: { type: "hospital_setup_test", id: r.id, ref: r.name }, detail: { to: r.price } });
    return r;
  };

  /** Super Admin: change the Hospital Setup price of one catalogue item. The price is written to Hospital Setup only. */
  const setPrice = async ({ hospitalId, user, id, price, confirmZero }) => {
    const rounded = checkPrice(price, confirmZero);
    if (typeof id !== "string" || !id || id.length > 200) throw new LmError("LMS_VALIDATION", "Choose a test.", 400, { field: "id" });
    if (!updatePrice) throw new LmError("LMS_UNAVAILABLE", "Price editing is not available.", 503);
    // A test priced by its fields has no editable total: the total IS the sum of its field prices.
    const def = tests ? (await tests.list(hospitalId)).find((t) => t.hmsTestId === id) : null;
    if (def && hasFieldPrices(def)) throw new LmError("LMS_FIELD_PRICED", "This test is priced by its fields, so its total is the sum of the field prices. Change the field prices in Tests > Edit test.", 409, { field: "price" });
    const r = await updatePrice(hospitalId, id, rounded);
    if (audit) await audit.record({ hospitalId, user, action: "catalogue.price", target: { type: "hospital_setup_test", id, ref: r.name }, detail: { from: r.before, to: r.after } });
    return { id, name: r.name, price: r.after };
  };

  /**
   * Super Admin: DELETE a billable test. It leaves the price list at once, so reception can no longer order it, and every patient category's
   * own price for it goes with it. The laboratory side (template, field settings, versions) is DEACTIVATED, not erased, and orders and reports
   * already made keep their own snapshot of the name and price: nothing that was billed or reported changes.
   */
  const removeTest = async ({ hospitalId, user, id }) => {
    if (typeof id !== "string" || !id || id.length > 200) throw new LmError("LMS_VALIDATION", "Choose a test.", 400, { field: "id" });
    if (!removeItem) throw new LmError("LMS_UNAVAILABLE", "Removing tests is not available.", 503);
    const r = await removeItem(hospitalId, id);
    const deactivated = [];
    if (tests) {
      for (const t of (await tests.list(hospitalId)).filter((x) => x.hmsTestId === id && x.active)) {
        await tests.setActive({ hospitalId, user, code: t.code, active: false });
        deactivated.push(t.code);
      }
    }
    if (audit) await audit.record({ hospitalId, user, action: "catalogue.remove", target: { type: "hospital_setup_test", id, ref: r.name }, detail: { deactivated } });
    return { id, name: r.name, deactivated };
  };

  const overview = async (hospitalId) => {
    const [items, defs] = await Promise.all([fetchCatalogue(hospitalId), tests.list(hospitalId)]);
    const byHmsId = new Map(defs.map((t) => [t.hmsTestId, t]));
    const catalogue = items.map((i) => {
      const t = byHmsId.get(i.id);
      return {
        id: i.id, name: i.name, price: i.price, demoPrice: !!i.demoPrice,                    // price: read from Hospital Setup, never stored
        status: !t ? "needs_configuration" : t.active ? "configured" : "configured_inactive",
        testCode: t ? t.code : null,
        // A test priced by its fields: its total is the SUM of the field prices (read-only on every screen); the map itself is not exposed here.
        ...(t && hasFieldPrices(t) ? { fieldPriced: true, fieldSum: sumPrices(t.fieldPrices) } : {}),
      };
    });
    const ids = new Set(items.map((i) => i.id));
    const removed = defs.filter((t) => !ids.has(t.hmsTestId)).map((t) => ({ testCode: t.code, name: t.name, hmsTestId: t.hmsTestId, hmsTestName: t.hmsTestName, active: t.active }));
    return { catalogue, removedFromHospitalSetup: removed };
  };
  return { overview, setPrice, addTest, removeTest };
};

module.exports = { createCatalogueService };
