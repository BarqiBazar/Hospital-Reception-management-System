/** Builds (warms) every CouchDB-style view index of the LOCAL PouchDB databases, one at a time, with timing. Run with the apps STOPPED. */
require("dotenv").config();
process.env.HMS_ENV = process.env.HMS_ENV || "local"; process.env.COUCH_DB_URI = ""; process.env.COUCH_DB_URI_PROD = "";
const db = require("../db/config");
const ONLY = (process.env.ONLY || "").split(",").filter(Boolean);
(async () => {
  const t0 = Date.now();
  const handles = Object.entries(db).filter(([k, v]) => /^db[A-Z]/.test(k) && v && typeof v.allDocs === "function" && (!ONLY.length || ONLY.includes(k)));
  for (const [name, h] of handles) {
    const dd = (await h.allDocs({ startkey: "_design/", endkey: "_design/\ufff0", include_docs: true })).rows;
    for (const r of dd) {
      const ddName = r.id.replace("_design/", "");
      for (const view of Object.keys((r.doc && r.doc.views) || {})) {
        const t = Date.now();
        try { await h.query(`${ddName}/${view}`, { limit: 1, reduce: false }); console.log(`${name} ${ddName}/${view}  ${((Date.now() - t) / 1000).toFixed(1)}s`); }
        catch (e) { console.log(`${name} ${ddName}/${view}  ERROR ${e.message}`); }
      }
    }
  }
  console.log(`WARM DONE in ${((Date.now() - t0) / 60000).toFixed(1)} min`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
