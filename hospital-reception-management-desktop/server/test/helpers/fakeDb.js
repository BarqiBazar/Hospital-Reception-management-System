/**
 * A tiny in-memory stand-in for the PouchDB handles in db/config, so controllers can be tested without
 * a database, a server, or a login.
 *
 * Every bug this session lived in a controller — a view that did not exist, fields dropped on the way
 * in, a zero-width date window, a total bucketed under the wrong heading. None of it was reachable by
 * the existing tests, which only cover pure utilities. This makes the controller layer testable.
 *
 * Views are supplied per-database as plain functions `(docs, opts) => rows`, so a test states the index
 * behaviour it depends on rather than re-implementing CouchDB.
 */
class FakeDb {
  constructor(views = {}) {
    this.docs = new Map();
    this.views = views;
    this.calls = [];           // every query made, for asserting WHICH index was used
  }

  seed(docs) {
    for (const d of docs) this.docs.set(d._id, { ...d });
    return this;
  }

  all() {
    return [...this.docs.values()];
  }

  async put(doc) {
    if (!doc || !doc._id) throw new Error("put() needs a doc with an _id");
    const existing = this.docs.get(doc._id);
    // Mirror CouchDB's optimistic concurrency: writing over a doc without its current _rev conflicts.
    if (existing && doc._rev !== existing._rev) {
      const err = new Error("Document update conflict");
      err.status = 409;
      err.name = "conflict";
      throw err;
    }
    const rev = `${(existing ? Number(String(existing._rev).split("-")[0]) : 0) + 1}-x`;
    this.docs.set(doc._id, { ...doc, _rev: rev });
    return { ok: true, id: doc._id, rev };
  }

  /**
   * PouchDB's bulk write. Unlike put() it does NOT reject the whole batch on one conflict — it reports
   * per-doc results — so a controller writing many docs at once behaves here as it does in production.
   */
  async bulkDocs(docs) {
    return (Array.isArray(docs) ? docs : []).map((doc) => {
      try {
        const existing = this.docs.get(doc._id);
        const rev = `${(existing ? Number(String(existing._rev).split("-")[0]) : 0) + 1}-x`;
        this.docs.set(doc._id, { ...doc, _rev: rev });
        return { ok: true, id: doc._id, rev };
      } catch (err) {
        return { error: true, id: doc._id, status: 409 };
      }
    });
  }

  async get(id) {
    const doc = this.docs.get(id);
    if (!doc) {
      const err = new Error("missing");
      err.status = 404;
      err.statusCode = 404;
      throw err;
    }
    return { ...doc };
  }

  async remove(doc) {
    this.docs.delete(doc._id || doc);
    return { ok: true };
  }

  async allDocs(opts = {}) {
    return { rows: this.all().map((d) => ({ id: d._id, key: d._id, value: { rev: d._rev }, ...(opts.include_docs ? { doc: { ...d } } : {}) })) };
  }

  async info() {
    return { doc_count: this.docs.size };
  }

  async query(name, opts = {}) {
    this.calls.push({ name, opts });
    const view = this.views[name];
    // The real PouchDB throws on an unknown view — which is exactly how the staff-edit 500 happened.
    if (!view) {
      const err = new Error(`missing named view: ${name}`);
      err.status = 404;
      err.name = "not_found";
      throw err;
    }
    return { rows: view(this.all(), opts) || [] };
  }
}

const path = require("path");
const SERVER = path.resolve(__dirname, "..", "..");

/** Replace `db/config` in the require cache so controllers pick up the fakes. */
const mockDbConfig = (dbs) => {
  const configPath = require.resolve(path.join(SERVER, "db", "config"));
  require.cache[configPath] = {
    id: configPath,
    filename: configPath,
    loaded: true,
    exports: dbs,
  };
  return dbs;
};

/**
 * Drop a module from the cache so the next require sees the mocked db/config.
 * `relPath` is relative to the SERVER root ("controllers/staff.controller"), not to this helper.
 */
const freshRequire = (relPath) => {
  const full = require.resolve(path.join(SERVER, relPath));
  delete require.cache[full];
  return require(full);
};

/** Minimal express-ish res that records what the controller answered. */
const mockRes = () => {
  const res = { statusCode: 200, body: null, headers: {} };
  res.status = (c) => { res.statusCode = c; return res; };
  res.json = (b) => { res.body = b; return res; };
  res.cookie = (k, v) => { res.headers[k] = v; return res; };
  return res;
};

module.exports = { FakeDb, mockDbConfig, freshRequire, mockRes };
