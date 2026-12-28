/**
 * @module LM/Config/NamedList
 * A laboratory list the Super Admin maintains: sample types and rejection reasons. Both are `code + name +
 * description + active`. Nothing is preloaded: the list starts empty and every entry is entered by the Super
 * Admin. Entries are never deleted (history must stay valid): they are deactivated and can be reactivated.
 */
const { LmError } = require("../common/errors");
const STARTER = "starter";
const { normalizeCode, str, bool, head, touch, bad } = require("./common");

/**
 * @param {object} o
 * @param {string} o.prefix        id prefix, e.g. "stype"  -> lms:stype:<CODE>
 * @param {string} o.type          document type, e.g. "lms_sample_type"
 * @param {string} o.label         human name for messages, e.g. "Sample type"
 * @param {Array<{key:string,max:number}>} [o.extraText]  optional extra text properties (e.g. container, collection instructions)
 * @param {(hospitalId:string, code:string)=>Promise<string|null>} [o.blockedReason]  returns a message when the entry
 *        is still in use and so cannot be deactivated
 * @param {(hospitalId:string, code:string)=>Promise<number>} [o.usageCheck]  how many records reference this entry;
 *        when given, `remove()` becomes available (deactivating stays always available regardless)
 */
const createNamedListService = ({ store, audit, prefix, type, label, blockedReason, usageCheck, extraText = [], now = () => new Date() }) => {
  const idFor = (code) => `lms:${prefix}:${code}`;

  const get = async (hospitalId, rawCode) => {
    const doc = await store.get(idFor(normalizeCode(rawCode)));
    return doc && doc.type === type && doc.hospitalId === hospitalId ? doc : null;
  };

  const list = async (hospitalId, { includeInactive = true } = {}) => {
    const rows = await store.query("configByType", { startkey: [hospitalId, type], endkey: [hospitalId, type, {}], include_docs: true });
    const docs = rows.map((r) => r.doc).filter(Boolean);
    return includeInactive ? docs : docs.filter((d) => d.active);
  };

  const create = async ({ hospitalId, user, body }) => {
    const code = normalizeCode(body && body.code);
    const doc = {
      ...head({ id: idFor(code), type, hospitalId, nowIso: now().toISOString(), user }),
      code, name: str(body.name, "name", { max: 120 }), description: str(body.description, "description", { required: false, max: 300 }), active: true,
    };
    for (const { key, max } of extraText) { const v = str(body[key], key, { required: false, max }); if (v) doc[key] = v; }
    if (body.source === STARTER) doc.source = STARTER;       // marks starter/demo data
    try { await store.create(doc); } catch (e) {
      if (e instanceof LmError && e.code === "LMS_DUPLICATE") throw new LmError("LMS_CODE_EXISTS", `${label} code ${code} already exists.`, 409, { field: "code" });
      throw e;
    }
    await audit.record({ hospitalId, user, action: `${prefix}.create`, target: { type, id: code, ref: doc.name } });
    return doc;
  };

  const update = async ({ hospitalId, user, code: rawCode, body }) => {
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", `${label} not found.`, 404);
    const { doc } = await store.update(idFor(code), (d) => {
      if (body.name !== undefined) d.name = str(body.name, "name", { max: 120 });
      if (body.description !== undefined) d.description = str(body.description, "description", { required: false, max: 300 });
      for (const { key, max } of extraText) {
        if (body[key] === undefined) continue;
        const v = str(body[key], key, { required: false, max });
        if (v) d[key] = v; else delete d[key];
      }
      return touch(d, { nowIso: now().toISOString(), user });
    });
    await audit.record({ hospitalId, user, action: `${prefix}.update`, target: { type, id: code, ref: doc.name } });
    return doc;
  };

  const setActive = async ({ hospitalId, user, code: rawCode, active }) => {
    const code = normalizeCode(rawCode);
    const flag = bool(active, "active", undefined);
    if (flag === undefined) throw bad("active", "active is required.");
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", `${label} not found.`, 404);
    if (!flag && blockedReason) {
      const reason = await blockedReason(hospitalId, code);
      if (reason) throw new LmError("LMS_IN_USE", reason, 409);
    }
    const { doc } = await store.update(idFor(code), (d) => { if (d.active === flag) return null; d.active = flag; return touch(d, { nowIso: now().toISOString(), user }); });
    await audit.record({ hospitalId, user, action: `${prefix}.${flag ? "activate" : "deactivate"}`, target: { type, id: code, ref: doc.name } });
    return doc;
  };

  /**
   * Delete an entry for good. Allowed ONLY when it is inactive (deactivate first) and, when a `usageCheck` was given,
   * never referenced by any record — a used entry stays (hidden) because those records still need its name.
   */
  const remove = async ({ hospitalId, user, code: rawCode }) => {
    const code = normalizeCode(rawCode);
    const current = await get(hospitalId, code);
    if (!current) throw new LmError("LMS_NOT_FOUND", `${label} not found.`, 404);
    if (current.active) throw new LmError("LMS_STILL_ACTIVE", `This ${label.toLowerCase()} is still active. Deactivate it first.`, 409);
    if (usageCheck) {
      const used = await usageCheck(hospitalId, code);
      if (used > 0) throw new LmError("LMS_IN_USE", `${current.name} has been used ${used} time${used === 1 ? "" : "s"}, so it cannot be deleted for good: existing records still need it. It stays hidden.`, 409, { uses: used });
    }
    if (!store.removeConfigEntry) throw new LmError("LMS_UNAVAILABLE", "Deleting is not available.", 503);
    await store.removeConfigEntry(idFor(code), [type]);
    await audit.record({ hospitalId, user, action: `${prefix}.delete`, target: { type, id: code, ref: current.name } });
    return { code, name: current.name };
  };

  return { get, list, create, update, setActive, remove, idFor };
};

module.exports = { createNamedListService };
