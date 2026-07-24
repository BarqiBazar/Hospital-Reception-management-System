/**
 * LEDGER demo seed → LOCAL PouchDB. Gives every receptionist a realistic Employee-Ledger history so the
 * "unsettled → settled" workflow is visible in the UI:
 *   - day-closings for the last N days, with per-desk cash counted against the system cash. Some desks
 *     balance, some come up SHORT (a few recovered the same day, others carried forward as owed), a few
 *     run an EXCESS (credit).
 *   - those closings drive the carried ledger via reconcileClosingLedger (exactly like the live app).
 *   - manual SETTLEMENT entries a few days later that pay back part/all of what was owed — so the table
 *     shows a spread of: cleared, partly-paid (still owing + aging), and freshly short.
 *
 * System cash per desk/day is taken from that desk's real cash transactions when present, otherwise a
 * plausible amount is synthesised so EVERY receptionist gets activity.
 *
 * Run with the desktop app STOPPED (PouchDB is single-writer):
 *     node scripts/seed-ledger.js                 (defaults: last 20 days)
 *     DAYS=30 node scripts/seed-ledger.js
 */
require("dotenv").config();
process.env.COUCH_DB_URI = ""; // local-only (no sync side effects during the write)
const { v4: uuid } = require("uuid");
const db = require("../db/config");
const { reconcileClosingLedger } = require("../controllers/ledger.controller");

const DAYS_BACK = parseInt(process.env.DAYS || "20", 10);

const rand = (a) => a[Math.floor(Math.random() * a.length)];
const randInt = (a, b) => a + Math.floor(Math.random() * (b - a + 1));
const chance = (p) => Math.random() < p;
const num = (n) => Number(n) || 0;
const round = (n) => Math.round((Number(n) || 0) * 100) / 100;
const localYMD = (d) => { const p = (n) => `${n}`.padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const ymdBack = (n) => { const d = new Date(); d.setHours(18, 0, 0, 0); d.setDate(d.getDate() - n); return { date: localYMD(d), iso: d.toISOString() }; };

const allDocs = async (pouch) => (await pouch.allDocs({ include_docs: true })).rows.filter((r) => !r.id.startsWith("_design")).map((r) => r.doc);

// Real cash collected per staff per local day (cash only — that's what a desk hands over).
const realCashByStaffDate = async (adminId, startDate, endDate) => {
  const map = {}; // staff -> date -> amount
  const txns = await allDocs(db.dbTransactions);
  for (const t of txns) {
    if (!t || t.type === "closing" || !t.createdAt) continue;
    if (t.adminId && t.adminId !== adminId) continue;
    if ((t.paymentMethod || "cash") !== "cash") continue;
    if (t.status === "delete" || t.status === "void") continue;
    const day = localYMD(new Date(t.createdAt));
    if (day < startDate || day > endDate) continue;
    const staff = `${t.createdByUser?._id || t.createdBy || ""}`;
    if (!staff) continue;
    const amount = num(t.paidAmount ?? t.grandTotal ?? t.fee?.total ?? 0);
    (map[staff] || (map[staff] = {}))[day] = num(map[staff][day]) + amount;
  }
  return map;
};

const REASON_SHORT_SETTLED = ["deposited", "expense"];   // recovered on the spot
const REASON_SHORT_OPEN = ["shortage", "other"];         // carried forward as owed
const NOTE_SETTLE = ["Cash returned in full", "Paid back at desk", "Recovered from salary", "Handed over next morning", "Cleared with accountant"];

(async () => {
  try {
    const admins = await allDocs(db.dbAdmin);
    const superAdmin = admins.find((a) => a.role === "admin") || admins[0];
    if (!superAdmin) throw new Error("No admin found — run scripts/seed-local.js first.");
    const adminId = superAdmin._id;

    const settings = (await allDocs(db.dbSettings))[0] || {};
    const opdFee = Number(settings.opdFee ?? 20) || 20;

    const staff = await allDocs(db.dbStaff);
    const receptionists = staff.filter((s) => s.staffRole === "receptionist" && (!s.adminId || s.adminId === adminId));
    if (!receptionists.length) throw new Error("No receptionists found — run scripts/seed-massive.js first.");

    const accountant = staff.find((s) => s.staffRole === "accountant");
    const actor = { id: accountant?._id || adminId, name: accountant?.name || superAdmin.name || "Accountant" };

    const startDate = ymdBack(DAYS_BACK).date;
    const endDate = ymdBack(0).date;
    const realCash = await realCashByStaffDate(adminId, startDate, endDate);

    // Give each receptionist a behaviour profile so the table has a realistic spread.
    const PROFILES = ["clean", "clean", "occasional", "occasional", "owing"];
    const profileOf = {};
    receptionists.forEach((r, i) => { profileOf[r._id] = PROFILES[i % PROFILES.length]; });

    // Track the shortfalls we carry (unsettled) per staff so we can pay some of them back afterwards.
    const carried = {}; // staffId -> total unsettled shortfall injected
    const addCarried = (id, amt) => { carried[id] = round(num(carried[id]) + amt); };

    let closingsWritten = 0;

    // ---- Build one closing per day, with a line per active receptionist.
    for (let dback = DAYS_BACK; dback >= 0; dback--) {
      const { date, iso } = ymdBack(dback);
      const lines = [];

      for (const r of receptionists) {
        const profile = profileOf[r._id];
        const real = num(realCash[r._id]?.[date]);
        // System cash for the day: real cash if this desk worked, else a synthesised busy/quiet day.
        const systemCash = real > 0 ? real : (chance(0.8) ? randInt(20, 70) * opdFee : 0);
        if (systemCash <= 0) continue; // desk didn't work that day

        let variance = 0;          // countedCash - systemCash
        let settled = true;
        let reasonCode = "";

        // How often a desk comes up short depends on the profile.
        const shortProb = profile === "owing" ? 0.5 : profile === "occasional" ? 0.28 : 0;
        if (shortProb && chance(shortProb)) {
          const amt = Math.min(systemCash, randInt(50, profile === "owing" ? 700 : 400));
          variance = -amt;
          // owing desks rarely recover on the spot; occasional desks often do.
          settled = profile === "owing" ? chance(0.2) : chance(0.55);
          reasonCode = settled ? rand(REASON_SHORT_SETTLED) : rand(REASON_SHORT_OPEN);
          if (!settled) addCarried(r._id, amt);
        } else if (chance(0.06)) {
          // occasional over-count → excess (credit).
          variance = randInt(20, 200);
          reasonCode = "excess";
          settled = true;
        }

        const countedCash = round(systemCash + variance);
        lines.push({
          key: r._id,
          name: r.name || r.username || "Unknown",
          visits: Math.max(1, Math.round(systemCash / opdFee)),
          systemCash: round(systemCash),
          countedCash,
          variance: round(variance),
          reasonCode: Math.abs(variance) >= 0.5 ? reasonCode : "",
          reasonNote: Math.abs(variance) >= 0.5 ? (variance < 0 ? (settled ? "Recovered same day" : "Short at count — to recover") : "Extra cash at count") : "",
          settled: Math.abs(variance) >= 0.5 ? settled : true,
          confirmed: true,
        });
      }

      if (!lines.length) continue;

      const systemCash = lines.reduce((s, l) => s + l.systemCash, 0);
      const countedCash = lines.reduce((s, l) => s + l.countedCash, 0);
      const shortTotal = lines.reduce((s, l) => s + (l.variance < 0 ? -l.variance : 0), 0);
      const excessTotal = lines.reduce((s, l) => s + (l.variance > 0 ? l.variance : 0), 0);
      const unresolvedTotal = lines.reduce((s, l) => s + (Math.abs(l.variance) >= 0.5 && !l.settled ? Math.abs(l.variance) : 0), 0);

      const _id = `closing:${adminId}:${date}`;
      const doc = {
        _id, type: "closing", adminId, date, lines,
        systemCash: round(systemCash), countedCash: round(countedCash), variance: round(countedCash - systemCash),
        shortTotal: round(shortTotal), excessTotal: round(excessTotal), unresolvedTotal: round(unresolvedTotal),
        unexplained: false, confirmedCount: lines.length,
        status: "closed", digital: 0, program: 0, visits: lines.reduce((s, l) => s + l.visits, 0),
        notes: "Seeded closing (demo).",
        savedBy: actor, savedAt: iso, updatedAt: iso,
        closedAt: iso, closedBy: actor, closingTime: "18:00", earlyClose: false, earlyReason: "",
      };
      try { const ex = await db.dbClosings.get(_id); doc._rev = ex._rev; } catch (e) { /* new */ }
      await db.dbClosings.put(doc);

      // Mirror the live app: derive the carried per-desk ledger from this closing.
      await reconcileClosingLedger(adminId, date, lines, actor);
      closingsWritten += 1;
    }

    // ---- SETTLEMENTS: pay back part/all of what was carried, so the table shows the full lifecycle.
    let settlementsWritten = 0;
    const settleDocs = [];
    for (const r of receptionists) {
      const owed = num(carried[r._id]);
      if (owed <= 0) continue;
      const profile = profileOf[r._id];
      // occasional desks clear (nearly) everything; owing desks pay back only part → still owe + age.
      const payFraction = profile === "owing" ? (0.3 + Math.random() * 0.35) : (0.85 + Math.random() * 0.15);
      let toPay = round(Math.min(owed, owed * payFraction));
      // Split into 1–2 instalments dated in the last few days.
      const instalments = toPay > 300 && chance(0.5) ? 2 : 1;
      let left = toPay;
      for (let i = 0; i < instalments; i++) {
        const amt = i === instalments - 1 ? left : round(left * (0.4 + Math.random() * 0.2));
        left = round(left - amt);
        if (amt <= 0) continue;
        const dback = randInt(0, Math.min(4, DAYS_BACK));
        const { date, iso } = ymdBack(dback);
        settleDocs.push({
          _id: `ledger:${adminId}:mn:${date}:${uuid()}`,
          type: "ledgerEntry", adminId, staffId: r._id, staffName: r.name || r.username || "Unknown",
          date, kind: "settlement", amount: amt, delta: -amt, settled: true,
          note: rand(NOTE_SETTLE), source: "manual",
          createdBy: actor, createdAt: iso, updatedAt: iso,
        });
        settlementsWritten += 1;
      }
    }
    if (settleDocs.length) await db.dbLedger.bulkDocs(settleDocs);

    // ---- Summary of what each receptionist now looks like.
    const owingNow = receptionists
      .map((r) => ({ name: r.name, owed: round(num(carried[r._id])), paid: round(settleDocs.filter((d) => d.staffId === r._id).reduce((s, d) => s + d.amount, 0)) }))
      .map((x) => ({ ...x, remaining: round(x.owed - x.paid) }))
      .filter((x) => x.owed > 0)
      .sort((a, b) => b.remaining - a.remaining);

    console.log(`\nLEDGER SEED OK — ${closingsWritten} day-closings, ${settlementsWritten} settlement entries across ${receptionists.length} receptionists (last ${DAYS_BACK} days).`);
    console.log("Spread (owed → still owing after settlements):");
    owingNow.forEach((x) => console.log(`  • ${x.name}: carried ${x.owed}, paid ${x.paid}, remaining ${x.remaining <= 0.5 ? "CLEARED" : x.remaining}`));
    console.log("\nOpen the app → Reports → Employee Ledger (month view) to see cleared / partly-paid / short desks.\n");
    process.exit(0);
  } catch (err) {
    console.error("LEDGER SEED FAILED:", err && err.stack ? err.stack : err);
    process.exit(1);
  }
})();
