/**
 * Loads the STARTER / DEMO laboratory catalogue (categories, sample types, rejection reasons, result templates,
 * tests) into the existing LM configuration and adds DEMO-priced items to Hospital Setup. Idempotent and
 * non-destructive: anything that already exists is left untouched. Run with the desktop app STOPPED:
 *
 *   node scripts/seed-lm-starter.js [--dry-run] [--hospital <super admin _id>]
 */
require("dotenv").config();
process.env.COUCH_DB_URI = "";

(async () => {
  try {
    const args = process.argv.slice(2);
    const dryRun = args.includes("--dry-run");
    const hi = args.indexOf("--hospital");
    const config = require("../db/config");
    const { setupDesignDocs } = require("../utils/setupDesignDocs");
    if (!dryRun) await setupDesignDocs();                     // additive: makes sure the LM views exist
    const lm = require("../lm").getServices();
    if (!lm) throw new Error("The LM database is not available.");

    let hospitalId = hi >= 0 ? args[hi + 1] : null;
    if (!hospitalId) {
      const ids = await lm.hospitalIds();
      if (ids.length !== 1) throw new Error(`Found ${ids.length} Super Admin accounts; pass --hospital <_id>. Candidates: ${ids.join(", ")}`);
      hospitalId = ids[0];
    }
    const settings = {
      read: async (h) => { const r = await config.dbSettings.query("settings/byUserId", { key: h, include_docs: true }); return r.rows.length ? r.rows[0].doc : null; },
      save: async (doc) => { await config.dbSettings.put(doc); },
    };
    const { seedStarterCatalogue } = require("../lm/seed/seedService");
    const report = await seedStarterCatalogue({ hospitalId, config: lm.config, settings, dryRun });
    console.log(`${dryRun ? "[DRY RUN] " : ""}Starter catalogue for hospital ${hospitalId}:`);
    console.log(JSON.stringify(report, null, 2));
    process.exit(0);
  } catch (err) {
    console.error("SEED LM STARTER FAILED:", err.message, err.details ? JSON.stringify(err.details) : "");
    process.exit(1);
  }
})();
