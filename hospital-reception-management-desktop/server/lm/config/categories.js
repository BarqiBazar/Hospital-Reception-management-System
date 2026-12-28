/**
 * @module LM/Config/Categories
 * Test categories as a tree: category -> subcategory -> subgroup (at most 3 levels), one document per node
 * `lms:cat:<CODE>` with a `parentCode`. Unique codes, no cycles, never deleted (deactivated instead). Starts empty.
 */
const { LmError } = require("../common/errors");
const { normalizeCode, str, bool, head, touch, bad } = require("./common");

const MAX_DEPTH = 3;
const TYPE = "lms_category";

const createCategoryService = ({ store, audit, testsUsingCategory, testsEverUsingCategory, now = () => new Date() }) => {
  const idFor = (code) => `lms:cat:${code}`;

  const list = async (hospitalId, { includeInactive = true } = {}) => {
    const rows = await store.query("configByType", { startkey: [hospitalId, TYPE], endkey: [hospitalId, TYPE, {}], include_docs: true });
    const docs = rows.map((r) => r.doc).filter(Boolean);
    return includeInactive ? docs : docs.filter((d) => d.active);
  };

  const get = async (hospitalId, rawCode) => {
    const doc = await store.get(idFor(normalizeCode(rawCode)));
    return doc && doc.type === TYPE && doc.hospitalId === hospitalId ? doc : null;
  };

  const byCode = (docs) => new Map(docs.map((d) => [d.code, d]));
  /** Depth of a node: 1 for a top-level category. Throws on a cycle or a missing parent. */
  const depthOf = (code, map, seen = new Set()) => {
    if (seen.has(code)) throw bad("parentCode", "A category cannot be placed under itself or one of its own subcategories.");
    seen.add(code);
    const node = map.get(code);
    if (!node) throw bad("parentCode", `Parent category ${code} does not exist.`);
    return node.parentCode ? 1 + depthOf(node.parentCode, map, seen) : 1;
  };
  const heightOf = (code, docs) => {
    const kids = docs.filter((d) => d.parentCode === code);
    return kids.length ? 1 + Math.max(...kids.map((k) => heightOf(k.code, docs))) : 1;
  };
  const descendants = (code, docs) => docs.filter((d) => d.parentCode === code).flatMap((d) => [d.code, ...descendants(d.code, docs)]);

  const create = async ({ hospitalId, user, body }) => {
    const code = normalizeCode(body && body.code);
    const docs = await list(hospitalId);
    const map = byCode(docs);
    const parentCode = body.parentCode ? normalizeCode(body.parentCode, "parentCode") : null;
    if (parentCode) {
      const parent = map.get(parentCode);
      if (!parent) throw bad("parentCode", `Parent category ${parentCode} does not exist.`);
      if (!parent.active) throw bad("parentCode", `Parent category ${parentCode} is inactive.`);
      if (depthOf(parentCode, map) + 1 > MAX_DEPTH) throw bad("parentCode", `Categories can be nested ${MAX_DEPTH} levels deep at most.`);
    }
    const doc = {
      ...head({ id: idFor(code), type: TYPE, hospitalId, nowIso: now().toISOString(), user }),
      code, name: str(body.name, "name", { max: 120 }), description: str(body.description, "description", { required: false, max: 300 }),
      parentCode, active: true,
    };
    if (body.source === "starter") doc.source = "starter";      // starter/demo data marker
    try { await store.create(doc); } catch (e) {
      if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_CODE_EXISTS", `Category code ${code} already exists.`, 409, { field: "code" });
      throw e;
    }
    await audit.record({ hospitalId, user, action: "category.create", target: { type: TYPE, id: code, ref: doc.name } });
    return doc;
  };

  const update = async ({ hospitalId, user, code: rawCode, body }) => {
    const code = normalizeCode(rawCode);
    const docs = await list(hospitalId);
    const map = byCode(docs);
    if (!map.get(code)) throw new LmError("LMS_NOT_FOUND", "Category not found.", 404);
    let newParent;
    if (body.parentCode !== undefined) {
      newParent = body.parentCode ? normalizeCode(body.parentCode, "parentCode") : null;
      if (newParent) {
        if (newParent === code || descendants(code, docs).includes(newParent)) throw bad("parentCode", "A category cannot be placed under itself or one of its own subcategories.");
        const parent = map.get(newParent);
        if (!parent) throw bad("parentCode", `Parent category ${newParent} does not exist.`);
        if (!parent.active) throw bad("parentCode", `Parent category ${newParent} is inactive.`);
        if (depthOf(newParent, map) + heightOf(code, docs) > MAX_DEPTH) throw bad("parentCode", `Categories can be nested ${MAX_DEPTH} levels deep at most.`);
      }
    }
    const { doc } = await store.update(idFor(code), (d) => {
      if (body.name !== undefined) d.name = str(body.name, "name", { max: 120 });
      if (body.description !== undefined) d.description = str(body.description, "description", { required: false, max: 300 });
      if (newParent !== undefined) d.parentCode = newParent;
      return touch(d, { nowIso: now().toISOString(), user });
    });
    await audit.record({ hospitalId, user, action: "category.update", target: { type: TYPE, id: code, ref: doc.name } });
    return doc;
  };

  const setActive = async ({ hospitalId, user, code: rawCode, active }) => {
    const code = normalizeCode(rawCode);
    const flag = bool(active, "active", undefined);
    if (flag === undefined) throw bad("active", "active is required.");
    const docs = await list(hospitalId);
    const map = byCode(docs);
    const current = map.get(code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Category not found.", 404);
    if (!flag) {
      if (docs.some((d) => d.parentCode === code && d.active)) throw new LmError("LMS_IN_USE", "Deactivate its active subcategories first.", 409);
      const used = testsUsingCategory ? await testsUsingCategory(hospitalId, code) : 0;
      if (used > 0) throw new LmError("LMS_IN_USE", `${used} active test(s) use this category. Deactivate or move them first.`, 409);
    } else if (current.parentCode && !(map.get(current.parentCode) || {}).active) {
      throw new LmError("LMS_IN_USE", "Reactivate its parent category first.", 409);
    }
    const { doc } = await store.update(idFor(code), (d) => { if (d.active === flag) return null; d.active = flag; return touch(d, { nowIso: now().toISOString(), user }); });
    await audit.record({ hospitalId, user, action: `category.${flag ? "activate" : "deactivate"}`, target: { type: TYPE, id: code, ref: doc.name } });
    return doc;
  };

  /**
   * Delete a category for good. Allowed ONLY when inactive, with no subcategory (active or not — reassign or delete
   * those first) and never used by any test, active or not (a deactivated test's setup still names its category).
   */
  const remove = async ({ hospitalId, user, code: rawCode }) => {
    const code = normalizeCode(rawCode);
    const docs = await list(hospitalId);
    const current = byCode(docs).get(code);
    if (!current) throw new LmError("LMS_NOT_FOUND", "Category not found.", 404);
    if (current.active) throw new LmError("LMS_STILL_ACTIVE", "This category is still active. Deactivate it first.", 409);
    if (docs.some((d) => d.parentCode === code)) throw new LmError("LMS_IN_USE", "It still has subcategories. Move or delete them first.", 409);
    const used = testsEverUsingCategory ? await testsEverUsingCategory(hospitalId, code) : 0;
    if (used > 0) throw new LmError("LMS_IN_USE", `${used} test${used === 1 ? "" : "s"} (active or not) still use this category, so it cannot be deleted for good. Change their category first.`, 409, { uses: used });
    if (!store.removeConfigEntry) throw new LmError("LMS_UNAVAILABLE", "Deleting is not available.", 503);
    await store.removeConfigEntry(idFor(code), [TYPE]);
    await audit.record({ hospitalId, user, action: "category.delete", target: { type: TYPE, id: code, ref: current.name } });
    return { code, name: current.name };
  };

  return { list, get, create, update, setActive, remove, MAX_DEPTH };
};

module.exports = { createCategoryService, MAX_DEPTH };
