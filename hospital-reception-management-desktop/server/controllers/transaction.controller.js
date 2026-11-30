const { v4: uuidv4 } = require("uuid");
const { startOfDay, endOfDay, parseISO, format, addDays, compareAsc } = require("date-fns");

const { generateTransactionRef, generateTokenNumber } = require("../utils/helpers");
const { QUEUE_STATES, matchesFilter, canVoidTransaction } = require("../utils/txPolicy");
const { isOpdAllowed, homeDeskOf } = require("../utils/opdScope");
const { logError } = require("../utils/logger");
const { dbPatients, dbProducts, dbTransactions, dbStock, dbExpenses, dbRefund, dbSettings, dbClaims } = require("../db/config");
const { claimFromTransaction, historyEntry, canTransition } = require("../utils/claims");
const { generateClaimRef } = require("./claim.controller");
const { computeBill } = require("../utils/feeEngine");
const { isTenderMethod } = require("../utils/patientBilling");
const { withFeeDefaults } = require("./settings.controller");
const { createStockHistoryEntry } = require("./stockHistory.controller");
const eventBus = require("../utils/eventBus");
const rollup = require("../utils/rollup");
const { appendAudit } = require("../utils/audit");
const { syncOrderSafe, inactiveTestsSafe, attributePricingSafe, getServices: getLmServices } = require("../lm");
const { reportBase, reportUrlFor } = require("../utils/reportUrl");
const { normalizeReferral, ReferralError } = require("../utils/referral");
const balance = require("../utils/balance");
const { foldIdQuery, idSearchText, idMatches } = require("../utils/patientId");
const { isValidCnic, CNIC_REQUIRED } = require("../utils/cnic");
const { readCollections, collectorIdOf } = require("../utils/collections");

/**
 * RAISE THE CLAIM for a visit a card scheme owes for (or that the patient fronted against an inactive
 * card). Server-side and idempotent: a claim is a demand for public money, so it is created here from
 * the priced transaction, never from anything a client sent.
 *
 * Deliberately non-fatal. The visit and its receipt are what the patient is standing there waiting
 * for; if the claim write fails, the transaction still stands and `claims/byTransaction` will show the
 * gap rather than the desk losing a registration to a background ledger.
 */
const raiseClaim = async (txn, user) => {
  try {
    if (!txn || (!txn.fee?.programme && !txn.fee?.recovery)) return null;
    // One claim per visit — a retried or replayed write must not bill the scheme twice.
    const existing = await dbClaims.query("claims/byTransaction", { key: [txn.adminId, txn._id] });
    if (existing.rows.length) return null;

    const claim = claimFromTransaction(txn, { claimRef: await generateClaimRef(), user });
    if (!claim) return null;
    await dbClaims.put({ _id: uuidv4(), ...claim });
    try { eventBus.broadcast("claims"); } catch (e) { /* non-fatal */ }
    return claim;
  } catch (err) {
    logError("TRANSACTION CONTROLLER - RAISE CLAIM: ", err.message);
    return null;
  }
};

/**
 * Put the claim's reference ON THE VISIT, so the patient's slip can print it as their voucher number.
 *
 * The claim is raised after the transaction is written (it is built FROM the saved transaction), so
 * this is a second small write rather than a field set up front. Non-fatal on failure: the claim still
 * exists and is still traceable by receipt number — the voucher is a convenience for the patient.
 */
const stampClaimRef = async (txn, claim) => {
  try {
    if (!claim?.claimRef) return txn;
    const fresh = await dbTransactions.get(txn._id);
    const updated = { ...fresh, claimRef: claim.claimRef, updatedAt: new Date().toISOString() };
    await dbTransactions.put(updated);
    return updated;
  } catch (err) {
    logError("TRANSACTION CONTROLLER - STAMP CLAIM REF: ", err.message);
    return txn;
  }
};

/** A cancelled visit owes nobody: its claim stops being money without leaving the audit trail. */
const voidClaimsFor = async (txn, user, reason) => {
  try {
    const r = await dbClaims.query("claims/byTransaction", { key: [txn.adminId, txn._id], include_docs: true });
    const docs = r.rows.map((x) => x.doc).filter(Boolean).filter((c) => canTransition(c.status, "voided"));
    if (!docs.length) return;
    await dbClaims.bulkDocs(docs.map((c) => ({
      ...c,
      status: "voided",
      history: [...(c.history || []), historyEntry(c.status, "voided", user, `Visit voided — ${reason || "no reason given"}`)],
      updatedAt: new Date().toISOString(),
    })));
    try { eventBus.broadcast("claims"); } catch (e) { /* non-fatal */ }
  } catch (err) {
    logError("TRANSACTION CONTROLLER - VOID CLAIM: ", err.message);
  }
};

// Drop the affected day's precomputed rollup so reports recompute it fresh on next read (fire-and-forget).
const invalidateRollup = (adminId, createdAt) => {
  let dropped = Promise.resolve();
  try { dropped = Promise.resolve(rollup.invalidateDay(adminId, rollup.localDay(createdAt))).catch(() => {}); } catch (e) { /* non-fatal */ }
  try { countCache.clear(); } catch (e) { /* non-fatal */ }
  try { windowCache.clear(); } catch (e) { /* non-fatal */ }
  return dropped;
};

/** Every day on which this visit has money: the visit's own day and the day of each later balance payment. */
const invalidateMoneyDays = (txn) => {
  const adminId = txn.adminId || txn.admin;
  const stamps = [txn.createdAt, ...balance.collectionsOf(txn).map((c) => c.receivedAt)].filter(Boolean);
  return Promise.all(stamps.map((at) => invalidateRollup(adminId, at)));
};

// Fee-only OPD transaction (government-hospital model, Phase 6). Replaces the pharmacy sale:
// no items/stock/products/inventory side-effects. Records a fee against a patient/visit with a
// server-side receipt number (T-<n>-<year>) and a per-OPD, per-day token number.
const createTransaction = async (req, res) => {
  const {
    patient_id,
    category = null, // { id, name, code, billingType } snapshot
    opd = null, // { id, name } snapshot
    doctor = null, // { id, name, specialization } snapshot
    // Laboratory only: who referred the patient — { type: internal|external|self, doctorId | hospitalName, doctorName }.
    // Validated and snapshotted by utils/referral; ignored on every other desk. Never affects pricing.
    referredBy = null,
    fee = {}, // { base, tests[], discount, total }
    // The AMOUNT is never read from the request — the server prices the visit from its own settings
    // (see computeBill / settle). The desk may only say HOW the patient handed over their share:
    //   paymentMethod: cash | card | bank_transfer | digital_wallet   (a tender; validated below)
    //   paymentRef:    the POS slip / transfer reference for a non-cash tender
    // "health_card" is not a tender — it means the card scheme owes the money, which the patient's
    // category decides. Resulting status: paid | health_card | partial | free.
    paymentMethod,
    paymentRef = "",
    // { number, beneficiary, status } — set for Health Card visits. `status` is what the desk found on
    // the card TODAY: an inactive card cannot be billed to the scheme, so the patient pays instead and
    // the hospital recovers it for them (see utils/patientBilling · splitDue).
    healthCard = null,
    tokenNumber, // optional; generated per OPD/day when absent
    orderNumber, // optional; used as the receipt number when provided (e.g. reprint/link)
    emergencyLevel = null, // P1..P5 for Emergency OPD (feeds the daily emergency report)
    // Emergency (ER) extras — captured at registration, kept on the visit record.
    arrivalAt = null,
    arrivalMode = "",
    broughtByName = "",
    broughtByRelation = "",
    isMLC = false,
    mlcStation = "",
    mlcRef = "",
    isUnknown = false,
    // Laboratory only: money received NOW, when less than the patient's share (0 = nothing yet). Absent = paid in
    // full, as before. The bill itself is still priced here; this can only lower what was received, never the total.
    amountPaid,
    // Idempotency key: one desk submission = one uuid, generated when the form session starts and
    // reused across retries of the SAME submission. It becomes the transaction _id, so the database
    // itself guarantees a retried/duplicated request can never record the fee twice.
    clientRequestId = "",
    // Explicit override for the near-duplicate guard below — only sent after the desk confirms the
    // second identical charge is intentional.
    allowDuplicate = false,
  } = req.body;

  // Multi-tenant scope: always the admin id.
  const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
  const createdByUser = {
    _id: req.user._id,
    role: req.user.role,
    name: req.user.name || req.user.fullName || req.user.username || "",
    // Snapshot for the laboratory module (which receptionist account created a lab order). Additive; display only.
    username: req.user.username || req.user.email || "",
    staffRole: req.user.role === "admin" ? null : (req.user.staffRole || "receptionist"),
    adminId,
  };

  try {
    if (!category) {
      return res.status(400).json({ message: "A visit category is required." });
    }

    // ---- IDEMPOTENT REPLAY (duplicate-charge protection, layer 1 of 2).
    // If this exact submission was already recorded (network drop before the response, a refresh, a
    // retry), return the existing transaction instead of charging again. Checked before any pricing
    // or numbering so a replay consumes nothing.
    const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    let requestKey = UUID_RE.test(`${clientRequestId}`.trim()) ? `${clientRequestId}`.trim().toLowerCase() : null;
    if (requestKey) {
      try {
        const existing = await dbTransactions.get(requestKey);
        if (existing && existing.adminId === adminId) {
          return res.status(200).json({ message: "Fee already recorded (duplicate request ignored)", transaction: existing, duplicate: true });
        }
        // Same _id under another tenant (astronomically unlikely for a uuid): don't reuse the key.
        requestKey = null;
      } catch (e) {
        if (e.status !== 404 && e.statusCode !== 404) throw e;
      }
    }

    // OPD desk scoping: a receptionist may only collect under the OPD(s) they were assigned. Everyone
    // else (Super Admin, MS, Accountant) is unrestricted. Non-OPD collections (e.g. pure lab) pass.
    // Desk code first (that is how assignments are expressed now), OPD id for legacy assignments.
    if (!isOpdAllowed(req.user, opd?.id, category?.code)) {
      return res.status(403).json({ message: "You are not assigned to this OPD desk. Choose one of your assigned OPDs." });
    }

    // ---- Laboratory "Referred by". Checked up front, before anything is priced or numbered, so a bad referral
    // never consumes a receipt number. An internal referral is matched against THIS hospital's doctor records (the
    // name on the order comes from that record); an external one is the desk's own text and creates nothing.
    let referral = null;
    if (category?.code === "laboratory") {
      try {
        referral = await normalizeReferral(referredBy, {
          findDoctor: async (doctorId) => {
            const { dbDoctors } = require("../db/config");
            const r = await dbDoctors.query("doctors/byUserIdAndId", { key: [adminId, doctorId], include_docs: true });
            return r.rows.length ? r.rows[0].doc : null;
          },
        });
      } catch (e) {
        if (e instanceof ReferralError) return res.status(400).json({ message: e.message, code: e.code });
        throw e;
      }
    }

    // ---- Resolve patient snapshot (walk-in supported). Snapshot the fields the Out-Door Patient
    // Ticket prints, so the slip is complete even if the patient record later changes.
    let patientSnapshot = {
      patient_name: "Walk-in", patient_phone: "", patient_ref: "", patient_cnic: "",
      patient_father: "", patient_age: null, patient_gender: "",
      patient_type: "", patient_card: "", patient_card_holder: "", patient_card_relation: "", patient_district: "",
    };
    let patientDoc = null;
    if (patient_id && patient_id !== "walk-in") {
      const pResp = await dbPatients.query("patients/byUserIdAndId", {
        key: [adminId, patient_id],
        include_docs: true,
      });
      if (!pResp.rows.length) {
        return res.status(404).json({ message: "Patient not found" });
      }
      const p = pResp.rows[0].doc;
      patientDoc = p;
      patientSnapshot = {
        patient_name: p?.name || "Unknown",
        patient_phone: p?.phone || "",
        patient_ref: p?.patient_id || "",
        patient_cnic: p?.cnic || "",
        patient_father: p?.fatherHusbandName || "",
        patient_age: p?.age ?? null,
        patient_gender: p?.gender || "",
        patient_type: p?.patientType || "",
        patient_card: p?.cardNumber || "",
        patient_card_holder: p?.cardHolderName || "",
        patient_card_relation: p?.cardHolderRelation || "",
        patient_district: p?.location?.district || "",
      };
    }

    // ---- Every visit needs the patient's CNIC, so there is no visit without a registered patient. (The laboratory
    // token's QR code opens the report only after the patient types it, see controllers/publicReport.controller.)
    // Checked before pricing and numbering, so a refused request consumes nothing.
    if (!isValidCnic(patientSnapshot.patient_cnic)) return res.status(400).json(CNIC_REQUIRED);

    // ---- PRICE THE VISIT HERE. The desk says what was sold; the server says what it costs, using its
    // own settings. Anything the client sent in `fee`/`paymentMethod`/`paymentStatus` is advisory only.
    const sResp = await dbSettings.query("settings/byUserId", { key: adminId, include_docs: true });
    const hospitalSettings = withFeeDefaults(sResp.rows.length ? sResp.rows[0].doc : {});

    // The one-time registration fee (private hospitals) belongs to a patient's FIRST visit — decided
    // by the ledger, not by whether the desk happened to have the patient loaded.
    let isNewPatient = false;
    if (patientSnapshot.patient_ref && hospitalSettings.hospitalType === "private") {
      const prior = await dbTransactions.query("transactions/byPatient", {
        startkey: [adminId, patientSnapshot.patient_ref, ""],
        endkey: [adminId, patientSnapshot.patient_ref, {}],
        limit: 1,
      });
      isNewPatient = prior.rows.length === 0;
    }

    // Laboratory tests priced by attribute: the desk sends which attributes the doctor advised; the server prices them.
    const feeTests = Array.isArray(fee?.tests) ? fee.tests : [];
    const attributeSelections = {};
    for (const t of feeTests) if (t && t.name && Array.isArray(t.attributeIds)) attributeSelections[`${t.name}`.trim().toLowerCase()] = t.attributeIds.map(String).slice(0, 200);
    const attributePricing = category?.code === "laboratory" ? await attributePricingSafe(adminId) : null;
    const priced = computeBill(hospitalSettings, patientDoc, {
      attributePricing, attributeSelections,
      deskCode: category?.code,
      specialtyName: category?.code === "specialist" ? category?.name : "",
      testNames: (Array.isArray(fee?.tests) ? fee.tests : []).map((t) => t?.name).filter(Boolean),
      isNewPatient,
      // Anything that is not a valid tender is ignored, so a bad value falls back to the desk's rule
      // rather than being written to the ledger.
      tender: isTenderMethod(paymentMethod) ? paymentMethod : undefined,
      // The desk holds the card in its hand; the record only remembers the last answer.
      cardStatus: healthCard?.status || patientDoc?.cardStatus,
    });
    if (priced.errors && priced.errors.length) return res.status(400).json({ message: priced.errors[0], errors: priced.errors, code: "LAB_ATTRIBUTE_SELECTION" });
    if (priced.warnings.length) {
      logError("TRANSACTION CONTROLLER - PRICING: ", new Error(priced.warnings.join(" | ")));
    }
    // A test the laboratory has switched off cannot be sold on a NEW order (existing orders and their prices are untouched).
    if (category?.code === "laboratory" && priced.fee.tests.length) {
      const inactive = await inactiveTestsSafe(adminId, priced.fee.tests);
      if (inactive.length) return res.status(400).json({ message: `These tests are inactive and cannot be ordered: ${inactive.join(", ")}`, code: "LAB_TEST_INACTIVE" });
    }
    const { base, tests, discount, total, recovery } = priced.fee;
    const testsTotal = tests.reduce((s, t) => s + (Number(t.price) || 0), 0);
    const settlement = priced.settlement;

    // ---- BALANCE BILLING (laboratory). Checked before numbering, so a refused request consumes nothing.
    let received = { amount: settlement.collected, partial: false };
    if (category?.code === "laboratory") {
      received = balance.parseAmountPaid(amountPaid, settlement.collected);
      if (received.error) return res.status(400).json({ message: received.error, code: "INVALID_AMOUNT_PAID" });
      // The claim ledger refunds an inactive-card patient on the understanding that they paid.
      if (received.partial && recovery > 0) {
        return res.status(400).json({ message: "An inactive Health Card visit must be paid in full.", code: "PART_PAYMENT_NOT_ALLOWED" });
      }
    }
    const paidNow = received.partial ? received.amount : settlement.collected;

    // ---- NEAR-DUPLICATE GUARD (duplicate-charge protection, layer 2 of 2).
    // The idempotency key can't catch a second browser tab or a second desk re-submitting the same
    // visit — each generates its own key. But the same patient, at the same desk category, for the
    // same amount, within seconds, is almost certainly one visit submitted twice. Refuse it (409)
    // and hand back the existing record so the desk reprints instead of charging again. Checked
    // BEFORE numbering so a blocked duplicate never consumes a receipt number or token.
    const DUP_WINDOW_MS = 20000;
    if (!allowDuplicate && patientSnapshot.patient_ref) {
      const sinceIso = new Date(Date.now() - DUP_WINDOW_MS).toISOString();
      const recent = await dbTransactions.query("transactions/byPatient", {
        startkey: [adminId, patientSnapshot.patient_ref, sinceIso],
        endkey: [adminId, patientSnapshot.patient_ref, {}],
        include_docs: true,
      });
      const dup = recent.rows
        .map((r) => r.doc)
        .filter(Boolean)
        .find(
          (t) =>
            t.status !== "void" &&
            t.status !== "delete" &&
            (t.category?.code || "") === (category?.code || "") &&
            Number(t.grandTotal) === Number(total)
        );
      if (dup) {
        return res.status(409).json({
          message: `This visit was already recorded moments ago (receipt ${dup.receiptNumber || dup.orderNumber || ""}). Reprint the slip instead of charging again.`,
          code: "DUPLICATE_SUSPECTED",
          // Another account's laboratory order is not handed to this desk; the message alone still stops a second charge.
          ...(balance.canSeeLabVisit(req.user, dup) ? { transaction: dup } : {}),
        });
      }
    }

    // ---- Server-side numbering (collision-safe across desks)
    const receiptNumber = orderNumber || (await generateTransactionRef());
    const today = new Date().toISOString().slice(0, 10);
    const finalToken =
      tokenNumber !== undefined && tokenNumber !== null && tokenNumber !== ""
        ? tokenNumber
        : await generateTokenNumber(adminId, opd?.id, today);

    const nowIso = new Date().toISOString();
    const transaction = {
      // The idempotency key IS the document id: the database's unique-_id constraint is what makes a
      // duplicate write physically impossible, not a check that could race.
      _id: requestKey || uuidv4(),
      orderNumber: receiptNumber,
      receiptNumber,
      tokenNumber: finalToken,
      patient_id: patient_id || "walk-in",
      ...patientSnapshot,
      // --- Government-hospital fee-only fields (Phase 6) ---
      category,
      opd,
      doctor,
      // Laboratory referral (internal doctor / external hospital and doctor / self). Absent = not recorded.
      ...(referral ? { referredBy: referral } : {}),
      // The ordering account's own desk, on a laboratory order. Absent on non-laboratory visits and on older records.
      ...(category?.code === "laboratory" ? { originDesk: homeDeskOf(req.user) } : {}),
      // `programme` is what a card scheme OWES the hospital; `collected` is money actually taken at
      // the desk. A mixed bill (scheme-covered tests + one charged exception) keeps both, so reports
      // never have to guess from a single payment method.
      // `recovery` is the slice of `collected` the patient only fronted because their card was not
      // active — it is NOT added to the total, and it is what the claim ledger will refund to them.
      fee: { base, tests, discount, total, programme: settlement.programme, collected: paidNow, recovery },
      subTotal: base + testsTotal,
      discount,
      grandTotal: total,
      paidAmount: paidNow,
      paymentMethod: settlement.method,
      paymentStatus: received.partial ? (paidNow > 0 ? "partial" : "unpaid") : settlement.status,
      // POS slip / transfer reference for a non-cash tender, so a payment can be traced back.
      paymentRef: paidNow > 0 && settlement.method !== "cash" ? `${paymentRef || ""}`.trim() : "",
      // Money still to come (see utils/balance). Only an unpaid or part-paid visit carries these fields.
      ...(received.partial ? { balance: { patientDue: settlement.collected, settledStatus: settlement.status }, collections: [], collectedLater: 0 } : {}),
      // Health Card snapshot — kept whenever a scheme is billed OR the patient fronted the money for
      // an inactive card, because both cases owe the ledger a claim. `status` is what the desk found
      // on the card at the time, so a later reactivation cannot rewrite why this visit was priced so.
      healthCard:
        settlement.programme > 0 || recovery > 0
          ? {
            number: healthCard?.number || patientSnapshot.patient_card || "",
            beneficiary: healthCard?.beneficiary || patientSnapshot.patient_card_holder || patientSnapshot.patient_name || "",
            status: priced.cardStatus,
          }
          : null,
      // Why this bill is what it is — the category and the rule behind every line, for later audit.
      billing: priced.audit,
      status: "paid", // recorded financial entry; paymentStatus carries paid/health_card/partial/free
      // OPD queue: an OPD visit joins the day's queue as "waiting"; non-OPD (e.g. pure lab) gets no token flow.
      queueStatus: opd && opd.id ? "waiting" : null,
      // Emergency triage level (P1..P5) + outcome (set later) — feed the daily emergency report.
      emergencyLevel: emergencyLevel || null,
      outcome: null,
      // Emergency (ER) registration extras — stored on the visit for the record & reports.
      arrivalAt: arrivalAt || null,
      arrivalMode: `${arrivalMode || ""}`,
      broughtByName: `${broughtByName || ""}`,
      broughtByRelation: `${broughtByRelation || ""}`,
      isMLC: !!isMLC,
      mlcStation: `${mlcStation || ""}`,
      mlcRef: `${mlcRef || ""}`,
      isUnknown: !!isUnknown,
      adminId,
      createdBy: req.user._id,
      createdByUser,
      createdAt: nowIso,
      updatedAt: nowIso,
    };

    try {
      await dbTransactions.put(transaction);
    } catch (e) {
      // Two in-flight copies of the SAME submission raced (double-click faster than the first write):
      // the first one won the _id. Return its record; the loser's receipt number is simply skipped —
      // a gap in the sequence, never a second charge.
      if ((e.status === 409 || e.statusCode === 409) && requestKey) {
        const existing = await dbTransactions.get(requestKey);
        return res.status(200).json({ message: "Fee already recorded (duplicate request ignored)", transaction: existing, duplicate: true });
      }
      throw e;
    }
    // A scheme-billed (or inactive-card) visit becomes a claim the accountant can chase — and its
    // reference goes back onto the visit so the slip can print it as the patient's voucher number.
    const raised = await raiseClaim(transaction, req.user);
    const saved = raised ? await stampClaimRef(transaction, raised) : transaction;
    invalidateRollup(adminId, nowIso);
    // Laboratory module: a billed lab visit becomes an LM order (idempotent; never blocks or fails billing).
    await syncOrderSafe(saved);
    // Live-refresh: a new fee affects the queue, transactions list, dashboard, reports & closing.
    eventBus.broadcast("transactions");
    eventBus.broadcast("queue");

    return res.status(201).json({
      message: "Fee recorded successfully",
      // The stamped copy — it carries the voucher (claim) number the slip prints.
      transaction: saved,
    });
  } catch (err) {
    // Before reporting a failure: if this submission's key already has a recorded transaction, a
    // parallel copy of the same request won the race — that IS this submission's outcome. Returning
    // it keeps every duplicate path deterministic (one fee, one receipt) instead of a scary 500.
    try {
      const key = `${clientRequestId || ""}`.trim().toLowerCase();
      if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(key)) {
        const existing = await dbTransactions.get(key);
        if (existing) {
          return res.status(200).json({ message: "Fee already recorded (duplicate request ignored)", transaction: existing, duplicate: true });
        }
      }
    } catch (e) { /* fall through to the real error */ }
    console.error(err);
    logError("TRANSACTION CONTROLLER - CREATE TRANSACTION (fee): ", err);
    return res.status(500).json({ message: err.message });
  }
};

// Ledger search never materialises more than this many transactions.
const TX_SEARCH_CAP = 500;

// Paginator totals are COUNTED, not reduced: PouchDB's leveldb adapter re-traverses a `_count` reduce
// on every call (measured: 28s over 250k rows), while a keys-only scan of the same range costs ~0.1ms
// per row. So the count is bounded — past COUNT_CAP rows the total is reported as capped and the UI
// shows "N+". Every page itself stays index-exact, so paging is unaffected.
//
// Measured here on 250k rows: counting to 5000 costs ~900ms, and because every recorded fee clears
// this cache, a busy desk paid that again on the next filter change. 1500 is 100+ pages at the usual
// 10 rows — far more than anyone scrolls — and the page itself is still index-exact, so the only thing
// lost past the cap is knowing whether "1500+" is 1600 or 90,000.
const COUNT_CAP = 1500;
const countCache = new Map(); // rangeKey -> { at, total, capped }
// Long enough that changing a filter, paging and coming back does not re-count. Any new/voided fee
// clears the cache outright (invalidateRollup), so a stale total cannot outlive an actual change.
const COUNT_TTL_MS = 120_000;

// ---------------------------------------------------------------- Report window memo
// The report + statistics endpoints aggregate a whole date window. Reading that window out of the
// listByDate index is the expensive part (a month here is ~11k documents, ~1.5s) and it was repeated
// in full on EVERY call — including each page change, each sort and each live-refresh tick, all of
// which ask for the exact same window. The slice is memoised briefly and dropped the moment any
// transaction changes (see invalidateRollup), so paging a report is now free after the first page.
const WINDOW_TTL_MS = 60_000;
const WINDOW_MAX_ROWS = 60_000; // don't hold a huge multi-year window in memory
const windowCache = new Map();

const readTxWindow = async (adminId, loKey, hiKey) => {
  const key = `${adminId}|${loKey}|${hiKey}`;
  const hit = windowCache.get(key);
  if (hit && Date.now() - hit.at < WINDOW_TTL_MS) return hit.rows;

  const resp = await dbTransactions.query("transactions/listByDate", {
    startkey: [adminId, loKey], endkey: [adminId, hiKey], reduce: false,
  });
  const rows = resp.rows.map((r) => r.value).filter(Boolean);
  if (rows.length <= WINDOW_MAX_ROWS) {
    if (windowCache.size > 8) windowCache.clear();
    windowCache.set(key, { at: Date.now(), rows });
  }
  return rows;
};

const countFacetRange = async (startkey, endkey, view = "transactions/facets") => {
  const cacheKey = JSON.stringify([view, startkey, endkey]);
  const hit = countCache.get(cacheKey);
  if (hit && Date.now() - hit.at < COUNT_TTL_MS) return hit;

  const resp = await dbTransactions.query(view, {
    startkey, endkey, reduce: false, limit: COUNT_CAP + 1,
  });
  const capped = resp.rows.length > COUNT_CAP;
  const entry = { at: Date.now(), total: capped ? COUNT_CAP : resp.rows.length, capped };
  countCache.set(cacheKey, entry);
  // Bound the cache: a handful of facet ranges are live at a time.
  if (countCache.size > 200) countCache.clear();
  return entry;
};

/**
 * Serve ONE page of a facet key-range straight from the `transactions/facets` index.
 *
 * The range is [adminId, facet, lo] … [adminId, facet, hi], so skip/limit page it DB-side and only the
 * requested rows are turned into documents (measured: ~11-32ms for a page, at any table size).
 */
const sendFacetPage = async (res, opts) => {
  const { adminId, facet, page, rows, sortField, sortOrder, date, startDate, endDate } = opts;
  // Any [owner, key, createdAt] index can be paged this way — the caller may name its own.
  const view = opts.view || "transactions/facets";
  // `listByDate`/`byCategoryDate` emit the document itself; asking for include_docs as well would
  // fetch every row twice.
  const emitsDoc = !!opts.emitsDoc;
  const lo = date || startDate || "";
  const hi = date ? date + "￿" : (endDate ? endDate + "￿" : "￿");
  const startkey = opts.startkey || [adminId, facet, lo];
  const endkey = opts.endkey || [adminId, facet, hi];
  const descending = sortOrder === -1;

  const [count, pageResp] = await Promise.all([
    countFacetRange(startkey, endkey, view),
    dbTransactions.query(view, {
      reduce: false,
      include_docs: !emitsDoc,
      startkey: descending ? endkey : startkey,
      endkey: descending ? startkey : endkey,
      descending,
      skip: page * rows,
      limit: rows,
    }),
  ]);

  const transactions = pageResp.rows.map((r) => r.doc || r.value).filter(Boolean);
  return res.status(200).json({
    transactions,
    totalTransactions: count.total,
    totalIsCapped: count.capped,
    pageInfo: { page, rows, sortField, sortOrder },
  });
};

/**
 * Walk a facet key-range in chunks, applying an in-memory predicate, and STOP as soon as enough rows
 * for the requested page exist. Used where two narrowings are combined (e.g. a receptionist's own
 * collections *and* the handover tab) and no single index range expresses both: the narrower facet
 * drives the walk, the other is a predicate, and nothing beyond the current page is ever read.
 *
 * @returns {{rows: object[], complete: boolean}} complete=false means the walk hit its scan budget,
 *          so the caller should report the total as capped rather than final.
 */
const scanFacetRange = async (startkey, endkey, { descending, predicate, need, scanCap = 20000, view = "transactions/facets", emitsDoc = false }) => {
  const CHUNK = 500;
  const out = [];
  let skip = 0;
  let scanned = 0;
  let exhausted = false;

  while (out.length < need && scanned < scanCap && !exhausted) {
    const resp = await dbTransactions.query(view, {
      reduce: false,
      include_docs: !emitsDoc,
      startkey: descending ? endkey : startkey,
      endkey: descending ? startkey : endkey,
      descending,
      skip,
      limit: CHUNK,
    });
    if (resp.rows.length < CHUNK) exhausted = true;
    skip += resp.rows.length;
    scanned += resp.rows.length;
    // `facets`/`byPatientTypeDate` emit null (+include_docs); `byCategoryDate` emits the doc itself.
    for (const r of resp.rows) { const d = r.doc || r.value; if (d && predicate(d)) out.push(d); }
  }
  return { rows: out, complete: exhausted };
};

/**
 * Resolve ledger search text to a bounded set of transactions, using indexes rather than a scan.
 *
 * Two indexed routes are unioned:
 *   1. receipt / order / token number  → the "r:" facet (exact match on what is printed on the slip)
 *   2. patient name / ID / phone / CNIC → the `patients/search` token index, then each matched
 *      patient's `transactions/byPatient` range
 *
 * Between them these cover how the ledger is actually searched, and neither reads the whole table.
 *
 * @returns {Promise<object[]>} matching transaction rows (light values from the indexes)
 */
const searchTransactions = async (adminId, filter) => {
  const q = filter.trim();
  if (!q) return [];
  const out = new Map();

  // 1. Receipt / order / token number — exact facet hit.
  const refResp = await dbTransactions.query("transactions/facets", {
    startkey: [adminId, `r:${q}`],
    endkey: [adminId, `r:${q}`, {}],
    reduce: false,
    include_docs: true,
  });
  for (const r of refResp.rows) if (r.doc) out.set(r.doc._id, r.doc);

  // 2. Patients matching the text, then their visits. The patient index is small and already fast, so
  // this turns "find every visit by Ahmed" into a handful of tiny key-range reads.
  const terms = foldIdQuery(q).split(/\s+/).filter(Boolean); // a typed patient ID, in the form the index holds
  const seek = [...terms].sort((a, b) => b.length - a.length)[0];
  const pResp = await dbPatients.query("patients/search", {
    startkey: [adminId, seek],
    endkey: [adminId, seek + "￿"],
    reduce: false,
    limit: 400,
    include_docs: true,
  });
  const refs = [...new Set(
    pResp.rows.map((r) => r.doc).filter(Boolean)
      .filter((p) => {
        if (terms.length < 2) return true;
        const hay = [p.name, p.fatherHusbandName, idSearchText(p.patient_id), p.phone, p.cnic]
          .filter(Boolean).join(" ").toLowerCase();
        return terms.every((t) => hay.includes(t));
      })
      .map((p) => p.patient_id).filter(Boolean)
  )].slice(0, 50);

  for (const ref of refs) {
    if (out.size >= TX_SEARCH_CAP) break;
    const tResp = await dbTransactions.query("transactions/byPatient", {
      startkey: [adminId, ref], endkey: [adminId, ref, {}], reduce: false,
    });
    for (const r of tResp.rows) if (r.value) out.set(r.value._id, r.value);
  }

  return [...out.values()];
};

const getAllTransactions = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    // Viewing one patient's full visit history (patientId) shows ALL their visits regardless of who
    // registered them. Otherwise a receptionist only sees their OWN collections; MS / Accountant / Super
    // Admin see the whole hospital.
    const patientId = (req.query.patientId || "").trim();
    const date = (req.query.date || "").trim(); // YYYY-MM-DD — single-day filter for daily reports
    const startDate = (req.query.startDate || "").trim(); // YYYY-MM-DD — inclusive range start (reports)
    const endDate = (req.query.endDate || "").trim();     // YYYY-MM-DD — inclusive range end (reports)
    const ownOnly = !patientId && req.user.role !== "admin" && (req.user.staffRole || "receptionist") === "receptionist"
      ? req.user._id : null;

    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "createdAt";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = (req.query.filter || "").toLowerCase();
    const handover = (req.query.handover || "").toLowerCase(); // "" | "received" | "pending"
    const category = (req.query.category || "").trim(); // e.g. "emergency" — read only that category
    // Patient category the visit was billed under (Civil / Health Card / …). Indexed as a "p:" facet,
    // so this narrows a key range rather than filtering the whole ledger in memory.
    const patientType = (req.query.patientType || "").toLowerCase().trim();
    // A visit recorded before "Service Card" was folded into "Government Employee" still carries the
    // old name on its snapshot; the index emits both, and this keeps the in-memory pass consistent.
    const matchesPatientType = (t) => {
      if (!patientType) return true;
      const got = `${t?.patient_type || ""}`.toLowerCase().trim();
      return got === patientType || (patientType === "government employee" && got === "service card");
    };

    const V = "transactions/listByDate";
    const rangeStart = [adminId];
    const rangeEnd = [adminId, {}];

    // FACET FAST PATH: a single non-date narrowing (own collections, a status tab, or a handover tab)
    // sorted by date → page DB-side off the `transactions/facets` index. This is what a receptionist
    // hits on EVERY ledger page view: `ownOnly` used to disqualify the fast path below and fall through
    // to the in-memory branch, which read all 250k transactions (~39s) to show 10 rows.
    const facet = ownOnly ? `c:${ownOnly}`
      : handover === "received" ? "h:1"
        : handover === "pending" ? "h:0"
          : null;

    // ---- INDEXED NARROWINGS, resolved as one rule instead of a branch per combination.
    //
    // Each active narrowing that has an index contributes a candidate key-range. The NARROWEST one
    // drives a bounded, early-stopping walk and every other narrowing becomes an in-memory predicate,
    // so adding a filter can only ever make the read smaller. Nothing here is unbounded, and — unlike
    // the old branch chain — a filter can never be silently dropped because no branch happened to
    // mention it. (`category` used to fall straight through the fast path below and do nothing.)
    const lo = date || startDate || "";
    const hi = date ? date + "￿" : (endDate ? endDate + "￿" : "￿");
    const candidates = [];
    if (patientType) {
      candidates.push({
        name: "patientType", view: "transactions/byPatientTypeDate",
        startkey: [adminId, patientType, lo], endkey: [adminId, patientType, hi],
        predicate: matchesPatientType,
      });
    }
    if (category) {
      candidates.push({
        name: "category", view: "transactions/byCategoryDate",
        startkey: [adminId, category, lo], endkey: [adminId, category, hi],
        predicate: (t) => (t?.category?.code || "") === category,
      });
    }
    if (facet) {
      candidates.push({
        name: "facet", view: "transactions/facets",
        startkey: [adminId, facet, lo], endkey: [adminId, facet, hi],
        predicate: ownOnly
          ? (t) => (t.createdBy || t.createdByUser?._id) === ownOnly
          : handover === "received"
            ? (t) => !!t.handedOver
            : (t) => !t.handedOver && (t.status || "") !== "delete",
      });
    }

    // A date window with nothing else: [adminId, createdAt] is itself a key range, so page it rather
    // than reading every row in the window. This is what "Last 30 days" hits, and on a 250k ledger
    // that window is ~120k rows — materialising it was what made the request fail.
    if (!candidates.length && (date || startDate || endDate)) {
      candidates.push({
        name: "date", view: V, emitsDoc: true,
        startkey: [adminId, lo], endkey: [adminId, hi],
        predicate: () => true,
      });
    }

    // Two or more indexed narrowings (e.g. Laboratory + Health Card): walk the smaller range and test
    // the rest as we go, stopping at the end of the requested page.
    if (candidates.length > 1 && !filter && !patientId && sortField === "createdAt") {
      const counts = await Promise.all(candidates.map((c) => countFacetRange(c.startkey, c.endkey, c.view)));
      let pick = 0;
      counts.forEach((c, i) => { if (c.total < counts[pick].total) pick = i; });
      const driver = candidates[pick];
      const others = candidates.filter((_, i) => i !== pick);
      const need = page * rows + rows;
      const { rows: hits, complete } = await scanFacetRange(driver.startkey, driver.endkey, {
        view: driver.view,
        emitsDoc: !!driver.emitsDoc,
        descending: sortOrder === -1,
        predicate: (t) => others.every((o) => o.predicate(t)),
        need,
      });
      return res.status(200).json({
        transactions: hits.slice(page * rows, (page + 1) * rows),
        totalTransactions: hits.length,
        totalIsCapped: !complete,
        pageInfo: { page, rows, sortField, sortOrder },
      });
    }

    // Exactly one indexed narrowing → page it straight off its own index, DB-side.
    if (candidates.length === 1 && !filter && !patientId && sortField === "createdAt") {
      const c = candidates[0];
      return await sendFacetPage(res, {
        adminId, facet, page, rows, sortField, sortOrder, date, startDate, endDate,
        view: c.view, emitsDoc: !!c.emitsDoc, startkey: c.startkey, endkey: c.endkey,
      });
    }

    // FAST PATH: default view (sorted by createdAt), no search/handover filter → page DB-side.
    // Only the requested page of LIGHT rows is materialised, and the total comes from the reduce.
    if (!filter && !handover && !patientType && !category && sortField === "createdAt" && !ownOnly && !patientId && !date && !startDate && !endDate) {
      const descending = sortOrder === -1;
      // Total for pagination: use the DB's own doc_count (O(1)) instead of a full-range `reduce`, which
      // PouchDB's leveldb adapter re-traverses on EVERY call (≈45s at 250k). doc_count is off only by the
      // design-doc count (1) — negligible for page numbers, and the page itself is still index-exact.
      const info = await dbTransactions.info();
      const totalTransactions = Math.max(0, (info.doc_count || 0) - 1);

      const pageResp = await dbTransactions.query(V, {
        reduce: false,
        // descending flips the key range, so swap start/end when descending.
        startkey: descending ? rangeEnd : rangeStart,
        endkey: descending ? rangeStart : rangeEnd,
        descending,
        skip: page * rows,
        limit: rows,
      });
      const transactions = pageResp.rows.map((r) => r.value);
      return res.status(200).json({
        transactions, totalTransactions, pageInfo: { page, rows, sortField, sortOrder },
      });
    }

    // FILTERED PATH: pick the NARROWEST DB-side range first (by patient or by date), so we never load
    // the whole ledger into memory just to throw most of it away. Only the remaining light filters
    // (ownOnly / handover / text search) run in memory, over the already-small result set.
    //
    // Whatever range is chosen, it is HARD-CAPPED: reachable only by combinations the indexed rules
    // above do not cover (a non-date sort, say), and no such combination is worth an out-of-memory
    // failure. Hitting the cap reports the total as capped rather than pretending it is final.
    const RANGE_CAP = 20000;
    let rangeResp;
    if (filter && !patientId && !category) {
      // TEXT SEARCH: resolved through the receipt-number facet + the patient search index, never by
      // reading the ledger. Any remaining narrowing (own collections, handover, a date window) is
      // applied below over this already-small result set.
      let list = await searchTransactions(adminId, filter);

      if (ownOnly) list = list.filter((t) => (t.createdBy || t.createdByUser?._id) === ownOnly);
      if (handover === "received") list = list.filter((t) => !!t.handedOver);
      else if (handover === "pending") list = list.filter((t) => !t.handedOver && (t.status || "") !== "delete");
      if (patientType) list = list.filter(matchesPatientType);
      if (date) list = list.filter((t) => (t.createdAt || "").slice(0, 10) === date);
      if (startDate) list = list.filter((t) => (t.createdAt || "").slice(0, 10) >= startDate);
      if (endDate) list = list.filter((t) => (t.createdAt || "").slice(0, 10) <= endDate);

      list.sort((a, b) => {
        let aVal, bVal;
        if (sortField === "createdAt") { aVal = new Date(a?.createdAt || 0).getTime(); bVal = new Date(b?.createdAt || 0).getTime(); }
        else { aVal = (a?.[sortField] ?? "").toString().toLowerCase(); bVal = (b?.[sortField] ?? "").toString().toLowerCase(); }
        if (aVal < bVal) return -1 * sortOrder;
        if (aVal > bVal) return 1 * sortOrder;
        return 0;
      });
      if (list.length > TX_SEARCH_CAP) list = list.slice(0, TX_SEARCH_CAP);

      return res.status(200).json({
        transactions: list.slice(page * rows, (page + 1) * rows),
        totalTransactions: list.length,
        pageInfo: { page, rows, sortField, sortOrder },
      });
    }
    if (patientId) {
      // One patient's whole history — a tiny key range on the byPatient index.
      rangeResp = await dbTransactions.query("transactions/byPatient", {
        startkey: [adminId, patientId], endkey: [adminId, patientId, {}], reduce: false, limit: RANGE_CAP + 1,
      });
    } else if (category) {
      // One CATEGORY over a date window — reads only that category's key-range (byCategoryDate index),
      // so an Emergency/Lab report never scans General/Specialist rows.
      const lo = date || startDate || "";
      const hi = date ? date : (endDate || "9999-12-31");
      rangeResp = await dbTransactions.query("transactions/byCategoryDate", {
        startkey: [adminId, category, lo], endkey: [adminId, category, hi + "￿"], reduce: false, limit: RANGE_CAP + 1,
      });
    } else if (date) {
      // A single day — [adminId, "YYYY-MM-DD"] … prefix-matches that day's createdAt values.
      rangeResp = await dbTransactions.query(V, {
        startkey: [adminId, date], endkey: [adminId, date + "￿"], reduce: false, limit: RANGE_CAP + 1,
      });
    } else if (startDate || endDate) {
      rangeResp = await dbTransactions.query(V, {
        startkey: [adminId, startDate || ""], endkey: [adminId, (endDate || "9999-12-31") + "￿"], reduce: false, limit: RANGE_CAP + 1,
      });
    } else if (ownOnly && handover) {
      // Own collections AND the handover tab. No single index range expresses both, so walk whichever
      // facet is narrower and test the other in memory, stopping at the end of the requested page.
      const wantReceived = handover === "received";
      const cRange = [[adminId, `c:${ownOnly}`], [adminId, `c:${ownOnly}`, {}]];
      const hRange = [[adminId, wantReceived ? "h:1" : "h:0"], [adminId, wantReceived ? "h:1" : "h:0", {}]];
      const [cN, hN] = await Promise.all([countFacetRange(...cRange), countFacetRange(...hRange)]);

      const useHandoverRange = hN.total < cN.total;
      const [sk, ek] = useHandoverRange ? hRange : cRange;
      const base = useHandoverRange
        ? (t) => (t.createdBy || t.createdByUser?._id) === ownOnly
        : (t) => (wantReceived ? !!t.handedOver : (!t.handedOver && (t.status || "") !== "delete"));
      const predicate = (t) => base(t) && matchesPatientType(t);

      const need = page * rows + rows;
      const { rows: hits, complete } = await scanFacetRange(sk, ek, {
        descending: sortOrder === -1, predicate, need,
      });
      return res.status(200).json({
        transactions: hits.slice(page * rows, (page + 1) * rows),
        totalTransactions: hits.length,
        totalIsCapped: !complete,
        pageInfo: { page, rows, sortField, sortOrder },
      });
    } else if (ownOnly) {
      // Own collections under a narrowing the fast path above doesn't cover (e.g. a non-date sort):
      // still only this staff member's slice of the facet index, never the whole ledger.
      const lo = date || startDate || "";
      const hi = date ? date + "￿" : (endDate ? endDate + "￿" : "￿");
      rangeResp = await dbTransactions.query("transactions/facets", {
        startkey: [adminId, `c:${ownOnly}`, lo], endkey: [adminId, `c:${ownOnly}`, hi],
        reduce: false, include_docs: true, limit: RANGE_CAP + 1,
      });
    } else {
      rangeResp = await dbTransactions.query(V, { startkey: rangeStart, endkey: rangeEnd, reduce: false, limit: RANGE_CAP + 1 });
    }
    // facets emits a null value + include_docs; the other views emit the document as the value.
    const rangeCapped = rangeResp.rows.length > RANGE_CAP;
    let list = rangeResp.rows.slice(0, RANGE_CAP).map((r) => r.value || r.doc).filter(Boolean);

    // patient / date already applied at the DB level above.
    if (ownOnly) list = list.filter((t) => (t.createdBy || t.createdByUser?._id) === ownOnly);
    // A patient's history shows every desk's visits, but not another account's laboratory orders (utils/balance).
    if (patientId) list = list.filter((t) => balance.canSeeLabVisit(req.user, t));

    if (handover === "received") list = list.filter((t) => !!t.handedOver);
    else if (handover === "pending") list = list.filter((t) => !t.handedOver && (t.status || "") !== "delete");

    // Applied here as well as in the index: a date/category/patient range above may have been the
    // narrower one, in which case the "p:" facet was never read.
    if (patientType) list = list.filter(matchesPatientType);

    if (filter) list = list.filter((t) => matchesFilter(t, filter));

    list.sort((a, b) => {
      let aVal, bVal;
      if (sortField === "createdAt") { aVal = new Date(a?.createdAt || 0).getTime(); bVal = new Date(b?.createdAt || 0).getTime(); }
      else { aVal = (a?.[sortField] ?? "").toString().toLowerCase(); bVal = (b?.[sortField] ?? "").toString().toLowerCase(); }
      if (aVal < bVal) return -1 * sortOrder;
      if (aVal > bVal) return 1 * sortOrder;
      return 0;
    });

    const totalTransactions = list.length;
    const paginated = list.slice(page * rows, (page + 1) * rows);
    return res.status(200).json({
      transactions: paginated, totalTransactions, totalIsCapped: rangeCapped,
      pageInfo: { page, rows, sortField, sortOrder },
    });
  } catch (err) {
    console.error("Error at getAllTransactions:", err);
    return res.status(500).json({ message: "Internal server error", error: err.message });
  }
};

// ---------------------------------------------------------------- Void / correction
// Voiding is record-only: the transaction is kept, marked status "void" with a reason + audit
// trail, and excluded from revenue. Permission (canVoidTransaction) lives in utils/txPolicy.
const voidTransaction = async (req, res) => {
  try {
    if (!canVoidTransaction(req.user)) {
      return res.status(403).json({ message: "You are not allowed to void a fee. Ask an Accountant or the Medical Superintendent." });
    }
    const reason = (req.body?.reason || "").toString().trim();
    if (!reason) return res.status(400).json({ message: "A reason is required to void a fee." });

    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const tx = await dbTransactions.get(req.params.id);
    if ((tx.adminId || tx.admin) !== adminId) return res.status(404).json({ message: "Transaction not found" });
    if (tx.status === "void") return res.status(400).json({ message: "This fee is already voided." });
    if (tx.status === "delete") return res.status(400).json({ message: "This transaction was deleted." });

    tx.status = "void";
    tx.queueStatus = tx.queueStatus ? "done" : tx.queueStatus; // drop out of the live queue
    tx.voidReason = reason;
    tx.voidedBy = req.user._id;
    tx.voidedByName = req.user.name || req.user.username || "";
    tx.voidedAt = new Date().toISOString();
    tx.updatedAt = tx.voidedAt;
    await dbTransactions.put(tx);
    await syncOrderSafe(tx);   // Laboratory module: cancel (or flag) the LM order for a voided lab visit
    // The scheme is no longer owed for a visit that did not happen.
    await voidClaimsFor(tx, req.user, reason);
    await invalidateMoneyDays(tx);
    // Append-only audit trail — the on-document stamps say where the record stands; this says who
    // moved it, when, and from what.
    await appendAudit({
      adminId, user: req.user, action: "transaction.void",
      target: { type: "transaction", id: tx._id, ref: tx.receiptNumber || "" },
      reason,
      before: { status: "paid", grandTotal: tx.grandTotal, ...(balance.hasBalance(tx) ? { received: balance.receivedOf(tx) } : {}) },
      after: { status: "void" },
    });
    eventBus.broadcast("transactions");
    eventBus.broadcast("queue");

    return res.status(200).json({ message: "Fee voided", id: tx._id });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ message: "Transaction not found" });
    logError("TRANSACTION CONTROLLER - VOID: ", err.message);
    return res.status(500).json({ message: err.message });
  }
};

// ---------------------------------------------------------------- OPD queue
// Today's OPD queue (visits that have a token), optionally for one OPD. Uses the light listByDate
// view over a single day's key-range, so it stays cheap regardless of total history size.
const getQueue = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const date = (req.query.date || new Date().toISOString().slice(0, 10)).toString();
    const opdFilter = (req.query.opd || "").toString();

    const resp = await dbTransactions.query("transactions/listByDate", {
      startkey: [adminId, date + "T00:00:00.000Z"],
      endkey: [adminId, date + "T23:59:59.999Z"],
      reduce: false,
    });
    let items = resp.rows
      .map((r) => r.value)
      .filter((t) => t.opd && t.opd.id && t.tokenNumber != null && t.status !== "delete" && t.status !== "void")
      .filter((t) => balance.canSeeLabVisit(req.user, t));
    if (opdFilter) items = items.filter((t) => t.opd.id === opdFilter);
    items.sort((a, b) => (Number(a.tokenNumber) || 0) - (Number(b.tokenNumber) || 0));

    // Per-OPD summary + "now serving".
    const byOpd = {};
    for (const it of items) {
      const k = it.opd.id;
      if (!byOpd[k]) byOpd[k] = { opd: it.opd, waiting: 0, serving: 0, done: 0, skipped: 0, nowServing: null };
      const st = it.queueStatus || "waiting";
      if (byOpd[k][st] !== undefined) byOpd[k][st] += 1;
      if (st === "serving") byOpd[k].nowServing = it.tokenNumber;
    }

    return res.status(200).json({ date, items, opds: Object.values(byOpd) });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - QUEUE: ", err.message);
    return res.status(500).json({ message: err.message });
  }
};

const updateQueueStatus = async (req, res) => {
  try {
    const status = (req.body?.status || "").toString();
    if (!QUEUE_STATES.has(status)) return res.status(400).json({ message: "Invalid queue status" });

    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const tx = await dbTransactions.get(req.params.id);
    if ((tx.adminId || tx.admin) !== adminId) return res.status(404).json({ message: "Transaction not found" });
    if (tx.status === "void" || tx.status === "delete") return res.status(400).json({ message: "This visit is no longer active." });

    tx.queueStatus = status;
    tx.updatedAt = new Date().toISOString();
    await dbTransactions.put(tx);
    eventBus.broadcast("queue");
    eventBus.broadcast("transactions");
    return res.status(200).json({ message: "Queue updated", id: tx._id, queueStatus: status });
  } catch (err) {
    if (err.status === 404) return res.status(404).json({ message: "Transaction not found" });
    logError("TRANSACTION CONTROLLER - QUEUE STATUS: ", err.message);
    return res.status(500).json({ message: err.message });
  }
};

const getTransactionsByStatus = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;

    // --- Validate status ---
    const rawStatus = (req.params.status || req.query.status || "").toString().trim().toLowerCase();
    const allowed = new Set(["paid", "pending", "delete", "refund", "void"]);
    if (!allowed.has(rawStatus)) {
      return res.status(400).json({
        message: `Invalid status "${rawStatus}". Allowed: ${[...allowed].join(", ")}`
      });
    }

    // --- Query params ---
    const page = parseInt(req.query.page) || 0;
    const rows = parseInt(req.query.rows) || 10;
    const sortField = req.query.sortField || "createdAt";
    const sortOrder = req.query.sortOrder === "1" ? 1 : -1;
    const filter = (req.query.filter || "").toLowerCase();

    const sd = (req.query.startDate || "").trim();
    const ed = (req.query.endDate || "").trim();

    // --- No search term: the status tab IS the key range, so page it DB-side off the facet index.
    // (This used to read every transaction in the window and filter in memory — ~39s at 250k rows.)
    if (!filter) {
      if (balance.seesEveryLabVisit(req.user)) {
        return await sendFacetPage(res, {
          adminId, facet: `s:${rawStatus}`, page, rows, sortField, sortOrder,
          date: "", startDate: sd, endDate: ed,
        });
      }
      // Some laboratory orders are hidden from this receptionist: walk the same range, keeping what may be shown, until
      // one row past the requested page (so the pages stay full and "next page" stays available).
      const facet = `s:${rawStatus}`;
      const { rows: hits, complete } = await scanFacetRange([adminId, facet, sd], [adminId, facet, `${ed}￿`], {
        descending: sortOrder === -1, predicate: (t) => balance.canSeeLabVisit(req.user, t), need: page * rows + rows + 1,
      });
      return res.status(200).json({
        transactions: hits.slice(page * rows, (page + 1) * rows),
        totalTransactions: hits.length,
        totalIsCapped: !complete,
        pageInfo: { page, rows, sortField, sortOrder },
      });
    }

    // --- With a search term: resolve it through the indexes, then keep only this status.
    let transactions = (await searchTransactions(adminId, filter))
      .filter(tx => (tx.status || "").toLowerCase() === rawStatus && balance.canSeeLabVisit(req.user, tx));
    if (sd) transactions = transactions.filter(t => (t.createdAt || "").slice(0, 10) >= sd);
    if (ed) transactions = transactions.filter(t => (t.createdAt || "").slice(0, 10) <= ed);

    // --- Sort ---
    transactions.sort((a, b) => {
      let aVal = (a?.[sortField] ?? "").toString().toLowerCase();
      let bVal = (b?.[sortField] ?? "").toString().toLowerCase();

      if (sortField === "createdAt") {
        aVal = new Date(a?.createdAt || 0).getTime();
        bVal = new Date(b?.createdAt || 0).getTime();
      }

      if (aVal < bVal) return -1 * sortOrder;
      if (aVal > bVal) return 1 * sortOrder;
      return 0;
    });

    // --- Paginate ---
    const totalTransactions = transactions.length;
    const paginated = transactions.slice(page * rows, (page + 1) * rows);

    // --- Respond ---
    return res.status(200).json({
      transactions: paginated,
      totalTransactions,
      status: rawStatus,
      pageInfo: { page, rows, sortField, sortOrder }
    });
  } catch (err) {
    console.error("Error at getTransactionsByStatus:", err);
    return res.status(500).json({ message: "Internal server error", error: err.message });
  }
};

const createPendingTransaction = async (req, res) => {
  const { patient_id, total = 0, items = [], paidAmount = 0, procedures } = req.body;
  let currentPatient = null;

  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    try {
      const existingPatient = await dbPatients.query("patients/byUserIdAndId", {
        key: [key, patient_id],
        include_docs: true,
      });

      if (existingPatient.rows.length === 0) {
        return res.status(404).json({ message: "Customer not found" });
      }
      currentPatient = existingPatient.rows[0].doc;
    } catch (err) {
      return res.status(500).json({ message: err.message });
    }

    // Validate all items before processing
    const stockQueries = items.map((item) => [key, item?.stock_id, item?.batchNumber]);
    const existingStock = await dbStock.query(
      "stock/byUserIdStockIdAndBatch",
      {
        keys: stockQueries,
        include_docs: true,
      }
    );

    const existingStockDocs = existingStock.rows.map((row) => row.doc);

    // Check if all products are valid
    if (existingStockDocs.length !== items.length) {
      return res.status(404).json({ message: "One or more items not found" });
    }

    const updatedItems = items.map((item) => {
      const stock = existingStockDocs.find((s) => s?._id === item?.stock_id);

      return {
        stock_id: stock?._id,
        dosageTimes: item.dosageTimes,
        quantity: item?.quantity || 1,
        unitType: item?.unitType,
      };
    });

    // Calculate total price
    // const total = updatedItems.reduce((sum, item) => sum + item.stock.price * (item?.quantity || 1), 0);

    const newTransaction = {
      _id: uuidv4(),
      orderNumber: await generateTransactionRef(),
      patient_id: currentPatient._id,
      items: updatedItems,
      procedures,
      total,
      paidAmount,
      status: "pending",
      createdBy: req.user._id,
      createdAt: new Date().toISOString(),
    };

    if (req.user.role !== "admin") {
      newTransaction.admin = req.user.adminId;
    }

    await dbTransactions.put(newTransaction);
    res.status(201).json(newTransaction);
  } catch (err) {
    console.error("Error creating pending transaction:", err);
    logError("TRANSACTION CONTROLLER - CREATE PENDING TRANSACTION: ", err);
    res.status(500).json({ message: err.message });
  }
};

const getPendingOrders = async (req, res) => {
  try {
    let key = req.user._id;

    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }

    const response = await dbTransactions.query(
      "transactions/byUserIdAndPendingStatus",
      {
        key: key,
        include_docs: true,
      }
    );
    const orders = response.rows.map((row) => row.doc);

    // Augment each order with product, stock, and patient details
    const augmentedOrders = await Promise.all(
      orders.map(async (order) => {
        // Fetch patient details
        const patientResult = await dbPatients.query("patients/byUserIdAndId", {
          key: [key, order.patient_id],
          include_docs: true,
        });
        const patient = patientResult.rows[0]?.doc;

        const augmentedItems = await Promise.all(
          order.items.map(async (item) => {
            // Fetch product details

            // Fetch stock details
            const stockResult = await dbStock.query("stock/byUserIdAndId", {
              key: [key, item.stock_id],
              include_docs: true,
            });

            const stock = stockResult.rows[0]?.doc;

            const productResult = await dbProducts.query("products/byUserIdAndId", {
              key: [key, stock.product_id],
              include_docs: true,
            });

            const product = productResult.rows[0]?.doc;

            // Augment item with product and stock details
            return {
              ...item,
              product_name: product?.name || "Unknown Product",
              product_packing: product?.packing,
              batchNumber: stock?.batchNumber,
              retailPrice: stock?.retailPrice,
              totalStock: stock?.totalStock,
              totalPacking: stock?.totalPacking,
              purchasePrice: stock?.purchasePrice,
              shelfNumber: product?.shelfNumber
            };
          })
        );

        return {
          ...order,
          patient_name: patient?.name,
          patient_ref: patient?.patient_id,
          items: augmentedItems,
        };
      })
    );

    res.status(200).json({
      pendingTransactions: augmentedOrders,
      pendingTransactionsCount: augmentedOrders?.length
    });
  } catch (err) {
    console.error("Error fetching pending orders:", err);
    res.status(500).json({ message: err.message });
  }
};

const removePendingTransaction = async (req, res) => {
  try {
    let key = req.user._id;
    if (req.user.role !== "admin") {
      key = req.user.adminId;
    }
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ message: "Transaction ID is required." });
    }

    // Fetch the transaction by ID
    const txResult = await dbTransactions.query(
      "transactions/byUserIdAndId",
      {
        key: [key, id],
        include_docs: true,
      }
    );

    if (!txResult.rows.length) {
      return res.status(404).json({ message: "Transaction not found." });
    }

    const transaction = txResult.rows[0].doc;

    if (transaction.status !== "pending") {
      return res.status(400).json({ message: "Only pending transactions can be deleted." });
    }

    // Mark as deleted
    transaction._deleted = true;
    await dbTransactions.put(transaction);

    // --- Fetch updated pending transactions (as in getPendingOrders) ---
    const response = await dbTransactions.query(
      "transactions/byUserIdAndPendingStatus",
      {
        key: key,
        include_docs: true,
      }
    );
    const orders = response.rows.map((row) => row.doc);

    // Augment each order with product, stock, and patient details
    const augmentedOrders = await Promise.all(
      orders.map(async (order) => {
        // Fetch patient details
        const patientResult = await dbPatients.query("patients/byUserIdAndId", {
          key: [key, order.patient_id],
          include_docs: true,
        });
        const patient = patientResult.rows[0]?.doc;

        const augmentedItems = await Promise.all(
          order.items.map(async (item) => {
            // Fetch stock details
            const stockResult = await dbStock.query("stock/byUserIdAndId", {
              key: [key, item.stock_id],
              include_docs: true,
            });
            const stock = stockResult.rows[0]?.doc;

            // Fetch product details
            const productResult = await dbProducts.query("products/byUserIdAndId", {
              key: [key, stock.product_id],
              include_docs: true,
            });
            const product = productResult.rows[0]?.doc;

            return {
              ...item,
              product_name: product?.name || "Unknown Product",
              product_packing: product?.packing,
              batchNumber: stock?.batchNumber,
              retailPrice: stock?.retailPrice,
              totalStock: stock?.totalStock,
              totalPacking: stock?.totalPacking,
              purchasePrice: stock?.purchasePrice,
              shelfNumber: product?.shelfNumber
            };
          })
        );

        return {
          ...order,
          patient_name: patient?.name,
          patient_ref: patient?.patient_id,
          items: augmentedItems,
        };
      })
    );

    res.status(200).json({
      message: "Pending transaction deleted successfully.",
      transactionId: transaction._id,
      pendingTransactions: augmentedOrders,
      pendingTransactionsCount: augmentedOrders?.length
    });
  } catch (err) {
    console.error("Error removing pending transaction:", err.message);
    logError("TRANSACTION CONTROLLER - REMOVE PENDING TRANSACTION: ", err.message);
    res.status(500).json({
      message: "An error occurred while deleting the pending transaction.",
      error: err.message
    });
  }
};

const deleteTransaction = async (req, res) => {
  try {
    // Deleting a recorded fee is restricted to Super Admin / Medical Superintendent / Accountant —
    // receptionists can only view collections, not remove them.
    if (!canVoidTransaction(req.user)) {
      return res.status(403).json({ message: "You are not allowed to delete a collection. Ask an Accountant or the Medical Superintendent." });
    }
    const adminScopeId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const { id } = req.params;

    if (!id) {
      return res.status(400).json({ message: "Transaction ID is required." });
    }

    // Fetch by primary id, then verify ownership by admin scope
    let transaction;
    try {
      transaction = await dbTransactions.get(id);
    } catch (e) {
      return res.status(404).json({ message: "Transaction not found." });
    }

    const txAdminId = transaction.adminId || transaction.admin;
    if (!txAdminId || txAdminId !== adminScopeId) {
      return res.status(403).json({ message: "Not authorized to delete this transaction." });
    }

    // Prevent deleting pendings here (use pending endpoint)
    if (transaction.status === "pending") {
      return res.status(400).json({
        message: "Use the pending removal endpoint to delete pending transactions.",
      });
    }

    // Idempotency: don't restock twice
    if (transaction.status === "delete") {
      return res.status(200).json({
        message: "Transaction already marked as deleted.",
        transactionId: transaction._id,
        status: transaction.status,
        deletedAt: transaction.deletedAt || null,
        deletedBy: transaction.deletedBy || null,
      });
    }

    // ===== Revert stock for each item =====
    const items = Array.isArray(transaction.items) ? transaction.items : [];
    const restockWarnings = [];

    for (const item of items) {
      try {
        if (!item || !item.stock_id) continue;

        // Find stock entry by admin + stock + batch
        const stockResult = await dbStock.query("stock/byUserIdStockIdAndBatch", {
          key: [adminScopeId, item.stock_id, item.batchNumber],
          include_docs: true,
        });

        if (!stockResult.rows.length) {
          restockWarnings.push(
            `Stock not found for stock_id=${item.stock_id} batch=${item.batchNumber || "N/A"}`
          );
          continue;
        }

        const stockEntry = stockResult.rows[0].doc;

        // Get product packing
        const productResult = await dbProducts.query("products/byUserIdAndId", {
          key: [adminScopeId, stockEntry.product_id],
          include_docs: true,
        });

        if (!productResult.rows.length) {
          restockWarnings.push(
            `Product not found for product_id=${stockEntry.product_id} (stock_id=${item.stock_id})`
          );
          continue;
        }

        const product = productResult.rows[0].doc;
        const productPacking = product.packing || 1;
        const qty = Number(item.quantity) || 0;

        if (qty <= 0) continue;

        if (item.unitType === "product") {
          // Reverse: add back product units
          stockEntry.totalStock = Number(stockEntry.totalStock || 0) + qty;
          stockEntry.totalPacking = Math.ceil(stockEntry.totalStock * productPacking);
        } else if (item.unitType === "subUnit") {
          // Reverse: add back subunits as fractional stock
          const stockToAdd = qty / productPacking;
          const newTotalStock = Number(stockEntry.totalStock || 0) + stockToAdd;
          stockEntry.totalStock = parseFloat(newTotalStock.toFixed(2));
          stockEntry.totalPacking = Math.ceil(stockEntry.totalStock * productPacking);
        } else {
          // Unknown unit type — best effort: treat as product units
          stockEntry.totalStock = Number(stockEntry.totalStock || 0) + qty;
          stockEntry.totalPacking = Math.ceil(stockEntry.totalStock * productPacking);
          restockWarnings.push(
            `Unknown unitType "${item.unitType}" for stock_id=${item.stock_id}; treated as "product".`
          );
        }

        // If it was out of stock and we added quantity, bring it back
        if (stockEntry.totalStock > 0 && stockEntry.status === "OUT_OF_STOCK") {
          delete stockEntry.status; // or set to "IN_STOCK" if you use that
        }

        await dbStock.put(stockEntry);
      } catch (e) {
        restockWarnings.push(
          `Failed to restock stock_id=${item?.stock_id} batch=${item?.batchNumber || "N/A"}: ${e.message}`
        );
        // continue with other items
      }
    }

    // ===== Soft delete the transaction =====
    const nowIso = new Date().toISOString();
    transaction.status = "delete";
    transaction.deletedAt = nowIso;
    transaction.deletedBy = req.user._id;
    transaction.deletedByUser = req.user; // full audit trail
    transaction.updatedAt = nowIso;

    await dbTransactions.put(transaction);
    await syncOrderSafe(transaction);   // Laboratory module: cancel (or flag) the LM order for a deleted lab visit
    await invalidateMoneyDays(transaction);
    eventBus.broadcast("transactions");
    await appendAudit({
      adminId: transaction.adminId || transaction.admin,
      user: req.user,
      action: "transaction.delete",
      target: { type: "transaction", id: transaction._id, ref: transaction.receiptNumber || transaction.orderNumber || "" },
      before: { status: "paid", grandTotal: transaction.grandTotal },
      after: { status: "delete" },
    });

    return res.status(200).json({
      message: "Transaction soft-deleted and stock restored.",
      transactionId: transaction._id,
      status: transaction.status,
      deletedAt: transaction.deletedAt,
      deletedBy: transaction.deletedBy,
      warnings: restockWarnings.length ? restockWarnings : undefined,
    });
  } catch (err) {
    console.error("Error soft-deleting transaction:", err);
    logError("TRANSACTION CONTROLLER - SOFT DELETE TRANSACTION: ", err);
    return res.status(500).json({ message: "Internal server error" });
  }
};

/**
 * Balance payments (always laboratory money) this user may be shown: those they received themselves, and those on a visit
 * they may see. The payment index does not say who raised the visit, so the visit itself is read when needed.
 */
const visibleCollections = async (user, payments) => {
  if (balance.seesEveryLabVisit(user)) return payments;
  const seen = new Map();
  const out = [];
  for (const p of payments) {
    if (collectorIdOf(p) === user._id) { out.push(p); continue; }
    if (!seen.has(p.transactionId)) {
      const tx = await dbTransactions.get(p.transactionId).catch((e) => { if (e.status === 404) return null; throw e; });
      seen.set(p.transactionId, !!tx && balance.canSeeLabVisit(user, tx));
    }
    if (seen.get(p.transactionId)) out.push(p);
  }
  return out;
};

const getTransactionsReport = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;

    const {
      createdBy,         // staff _id (optional)
      page: _page,
      rows: _rows,
      sortField: _sortField,
      sortOrder: _sortOrder,
      filter: _filter,
      startDate,
      endDate,
    } = req.query;

    // A plain "YYYY-MM-DD" parses to MIDNIGHT, so passing the same date as start and end produced a
    // zero-width window and a same-day report came back empty. A date means the WHOLE day; an explicit
    // date-time is still honoured to the second.
    const hasTime = (v) => typeof v === "string" && v.includes("T");
    const start = startDate ? (hasTime(startDate) ? parseISO(startDate) : startOfDay(parseISO(startDate))) : startOfDay(new Date());
    const end = endDate ? (hasTime(endDate) ? parseISO(endDate) : endOfDay(parseISO(endDate))) : endOfDay(new Date());

    const page = parseInt(_page ?? "0", 10) || 0;
    const rows = parseInt(_rows ?? "10", 10) || 10;
    const sortField = _sortField || "createdAt";
    const sortOrder = _sortOrder === "1" ? 1 : -1;
    const filter = (_filter || "").toLowerCase();

    const startMs = start.getTime();
    const endMs = end.getTime();

    // ---- DATE-SCOPED via the [adminId, createdAt] index — only the window is read, never a full scan,
    // and the slice is memoised so paging/sorting the report doesn't re-read it every time.
    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const windowRows = await readTxWindow(
      adminId, dayKey(startMs - 86400000), dayKey(endMs + 86400000) + "￿"
    );

    const allowedStatuses = new Set(["paid", "refund"]);

    // ---- Filter by status + date ----
    let transactions = windowRows
      .filter(t => {
        const st = (t?.status || "").toLowerCase();
        if (!allowedStatuses.has(st)) return false;
        const tMs = new Date(t.createdAt).getTime();
        return !isNaN(tMs) && tMs >= startMs && tMs <= endMs;
      });

    // staff filter (transactions)
    if (createdBy) {
      transactions = transactions.filter(t =>
        String(t?.createdBy) === String(createdBy) ||
        String(t?.createdByUser?._id) === String(createdBy)
      );
    }

    // Another account's laboratory orders are neither listed nor totalled for a receptionist who does not work that desk.
    transactions = transactions.filter(t => balance.canSeeLabVisit(req.user, t));

    // ---- Text filter ----
    if (filter) {
      transactions = transactions.filter(
        tx =>
          tx?.orderNumber?.toLowerCase()?.includes(filter) ||
          tx?.patient_name?.toLowerCase()?.includes(filter) ||
          tx?.patient_phone?.toLowerCase()?.includes(filter) ||
          idMatches(tx?.patient_ref, filter) ||
          tx?._id?.toLowerCase()?.includes(filter)
      );
    }

    // Balances received in the window (whatever day the visit was), by who received them, under the same text filter.
    const payments = await visibleCollections(req.user, (await readCollections(adminId, startMs, endMs))
      .filter((c) => !createdBy || String(collectorIdOf(c)) === String(createdBy))
      .filter((c) => !filter || idMatches(c.patient_ref, filter) || [c.receiptNumber, c.patient_name, c.patient_phone, c.transactionId].some((v) => String(v || "").toLowerCase().includes(filter))));

    // ---- Sort ----
    transactions.sort((a, b) => {
      let aVal = (a?.[sortField] ?? "").toString().toLowerCase();
      let bVal = (b?.[sortField] ?? "").toString().toLowerCase();
      if (sortField === "createdAt") {
        aVal = new Date(a?.createdAt || 0).getTime();
        bVal = new Date(b?.createdAt || 0).getTime();
      }
      if (aVal < bVal) return -1 * sortOrder;
      if (aVal > bVal) return 1 * sortOrder;
      return 0;
    });

    const totalRecords = transactions.length;
    const paginated = transactions.slice(page * rows, (page + 1) * rows);

    // ---- Aggregates ----
    let totalGrandTotal = 0;
    let totalPaidAmount = 0;
    let totalDiscount = 0;
    let totalServiceFee = 0;
    let totalFee = 0;
    let totalExpenses = 0;

    let totalRefundsAmount = 0;
    let totalRefundsCost = 0;
    let totalRefundsProfitAdjustment = 0;

    const dailySales = {};

    for (const t of transactions) {
      const tDate = format(new Date(t.createdAt), "yyyy-MM-dd");
      if (!dailySales[tDate]) {
        dailySales[tDate] = {
          totalSales: 0,
          totalProfit: 0,
          serviceFees: 0,
          fees: 0,
          expenses: 0,
          refunds: 0,
          transactions: 0,
        };
      }

      const grandTotal = Number(t.grandTotal || 0);
      const paidAmount = Number(t.paidAmount || 0);
      const discount = Number(t.discount || 0);
      const serviceFee = Number(t.serviceFee || 0);
      const fee = Number(t.fee || 0);

      totalGrandTotal += grandTotal;
      totalPaidAmount += paidAmount;
      totalDiscount += discount;
      totalServiceFee += serviceFee;
      totalFee += fee;

      dailySales[tDate].totalSales += grandTotal;
      dailySales[tDate].serviceFees += serviceFee;
      dailySales[tDate].fees += fee;
      dailySales[tDate].transactions += 1;

      // ---- Refunds per transaction ----
      const refunds = Array.isArray(t.refunds) ? t.refunds : [];
      for (const rf of refunds) {
        const rDate = format(new Date(rf.createdAt), "yyyy-MM-dd");
        if (!dailySales[rDate]) {
          dailySales[rDate] = {
            totalSales: 0,
            totalProfit: 0,
            serviceFees: 0,
            fees: 0,
            expenses: 0,
            refunds: 0,
            transactions: 0,
          };
        }
        const refundTotal = Number(rf.refundTotal || 0);
        const refundCost = Number(rf.refundCostTotal || 0);
        const refundProfit = Number(rf.refundProfitTotal || 0);

        totalRefundsAmount += refundTotal;
        totalRefundsCost += refundCost;
        totalRefundsProfitAdjustment += refundProfit;

        dailySales[rDate].refunds += refundTotal;
        dailySales[rDate].totalProfit -= refundProfit;
      }
    }

    // Money received on balances counts as paid in this window; sales stay the billed figures of the window's visits.
    const totalCollections = payments.reduce((s, c) => s + (Number(c.amount) || 0), 0);
    totalPaidAmount += totalCollections;
    const totalOutstanding = transactions.reduce((s, t) => s + balance.outstandingOf(t), 0);

    // ========== EXPENSES (filtered by date AND staff when provided) ==========
    const dailyExpenses = {};
    const amountOf = (doc) =>
      Number(
        doc?.amount ??
        doc?.expenseAmount ??
        doc?.total ??
        doc?.price ??
        doc?.value ??
        0
      );

    if (createdBy) {
      // Filter expenses by staff within the same date window
      const expResp = await dbExpenses.query("expenses/byDateRange", {
        startkey: [adminId, format(start, "yyyy-MM-dd")],
        endkey: [adminId, format(end, "yyyy-MM-dd")],
        include_docs: true,
        reduce: false,
        inclusive_end: true,
      });

      let staffNameFromExpenses = null;

      for (const row of expResp.rows || []) {
        const doc = row.doc || {};
        const expBy =
          String(doc.createdBy ?? doc.createdByUser?._id ?? "") || "";
        if (String(expBy) !== String(createdBy)) continue;

        // sum only this staff's expenses
        const expDateISO =
          doc.createdAt || doc.date || (row.key && row.key[1]);
        if (!expDateISO) continue;

        const dateKey = format(new Date(expDateISO), "yyyy-MM-dd");
        const val = amountOf(doc);
        totalExpenses += val;
        dailyExpenses[dateKey] = (dailyExpenses[dateKey] || 0) + val;

        // try to capture human name
        if (!staffNameFromExpenses) {
          staffNameFromExpenses =
            doc.createdByUser?.name ||
            doc.createdByUser?.username ||
            doc.createdByName ||
            null;
        }
      }

      // derive a display name for window.createdBy if needed
      let createdByName = null;
      const txHit = transactions.find(
        (t) =>
          String(t?.createdBy) === String(createdBy) ||
          String(t?.createdByUser?._id) === String(createdBy)
      );
      createdByName =
        txHit?.createdByUser?.name ||
        txHit?.createdByUser?.username ||
        staffNameFromExpenses ||
        payments[0]?.receivedBy?.name ||
        null;

      // ---- apply daily expenses to dailySales buckets
      for (const [date, value] of Object.entries(dailyExpenses)) {
        if (!dailySales[date]) {
          dailySales[date] = {
            totalSales: 0,
            totalProfit: 0,
            serviceFees: 0,
            fees: 0,
            expenses: 0,
            refunds: 0,
            transactions: 0,
          };
        }
        dailySales[date].expenses += value;
      }

      // ---- respond
      return res.status(200).json({
        transactions: paginated,
        totalTransactions: totalRecords,
        reportTotals: {
          totalGrandTotal,
          totalPaidAmount,
          totalDiscount,
          totalServiceFee,
          totalFee,
          count: totalRecords,
          totalRefundsAmount,
          totalRefundsCost,
          totalRefundsProfitAdjustment,
          totalExpenses,
          totalCollections,
          totalOutstanding,
          netSales: Math.max(0, totalGrandTotal - totalRefundsAmount),
          netProfit: Math.round(
            totalGrandTotal - totalRefundsProfitAdjustment - totalExpenses
          ),
        },
        collections: payments,
        dailySales,
        // ✅ show NAME instead of id
        window: {
          createdBy: createdByName || String(createdBy),
          startISO: start.toISOString(),
          endISO: end.toISOString(),
        },
        pageInfo: { page, rows, sortField, sortOrder },
      });
    } else {
      // No staff filter → keep efficient grouped reduce
      const expResp = await dbExpenses.query("expenses/byDateRange", {
        startkey: [adminId, format(start, "yyyy-MM-dd")],
        endkey: [adminId, format(end, "yyyy-MM-dd")],
        group: true,
        group_level: 2,
        reduce: true,
        inclusive_end: true,
      });

      for (const row of expResp.rows || []) {
        const date = row.key[1];
        const value = Number(row.value) || 0;
        totalExpenses += value;
        dailyExpenses[date] = (dailyExpenses[date] || 0) + value;
      }

      for (const [date, value] of Object.entries(dailyExpenses)) {
        if (!dailySales[date]) {
          dailySales[date] = {
            totalSales: 0,
            totalProfit: 0,
            serviceFees: 0,
            fees: 0,
            expenses: 0,
            refunds: 0,
            transactions: 0,
          };
        }
        dailySales[date].expenses += value;
      }

      return res.status(200).json({
        transactions: paginated,
        totalTransactions: totalRecords,
        reportTotals: {
          totalGrandTotal,
          totalPaidAmount,
          totalDiscount,
          totalServiceFee,
          totalFee,
          count: totalRecords,
          totalRefundsAmount,
          totalRefundsCost,
          totalRefundsProfitAdjustment,
          totalExpenses,
          totalCollections,
          totalOutstanding,
          netSales: Math.max(0, totalGrandTotal - totalRefundsAmount),
          netProfit: Math.round(
            totalGrandTotal - totalRefundsProfitAdjustment - totalExpenses
          ),
        },
        collections: payments,
        dailySales,
        // no staff filter → no specific name
        window: { createdBy: null, startISO: start.toISOString(), endISO: end.toISOString() },
        pageInfo: { page, rows, sortField, sortOrder },
      });
    }
  } catch (err) {
    console.error("Error in getTransactionsReport:", err);
    logError("TRANSACTION CONTROLLER - GET TRANSACTIONS REPORT: ", err);
    return res.status(500).json({ message: "Internal server error", error: err.message });
  }
};

const calculateTransactionStatistics = async (req, res) => {
  try {
    const { startDate, endDate } = req.query;

    // Inclusive window (local time)
    const start = startDate ? startOfDay(parseISO(startDate)) : startOfDay(new Date());
    const end = endDate ? endOfDay(parseISO(endDate)) : endOfDay(new Date());

    const startMs = start.getTime();
    const endMs = end.getTime();

    // Admin scope
    const scopeId = req.user.role === "admin" ? req.user._id : req.user.adminId;

    // ---- DATE-SCOPED via the [adminId, createdAt] index — only the window is read, never a full scan,
    // and the slice is shared with the report endpoint through the same short-lived memo.
    const dayKey = (ms) => new Date(ms).toISOString().slice(0, 10);
    const windowRows = await readTxWindow(
      scopeId, dayKey(startMs - 86400000), dayKey(endMs + 86400000) + "￿"
    );

    const transactions = windowRows
      .filter(tx => {
        const st = (tx?.status || "").toLowerCase();
        if (st === "delete" || st === "void") return false;
        const tMs = new Date(tx.createdAt).getTime();
        return Number.isFinite(tMs) && tMs >= startMs && tMs <= endMs;
      });

    // Running totals
    let totalSales = 0;
    let totalCost = 0;
    let totalProfit = 0;
    let totalServiceFee = 0;
    let totalFee = 0;
    let totalDiscount = 0;
    let totalExpenses = 0;
    let walkInCount = 0;
    let registeredPatientCount = 0;

    // Refund totals
    let totalRefundsAmount = 0;
    let totalRefundsCost = 0;
    let totalRefundsProfitAdjustment = 0;

    const productSales = {};
    const patientSummary = {};
    const dailySales = {};
    const ymd = (d) => format(new Date(d), "yyyy-MM-dd");

    for (const tx of transactions) {
      const grandTotal = Number(tx.grandTotal) || 0;
      const discount = Number(tx.discount) || 0;
      const serviceFee = Number(tx.serviceFee) || 0;
      const fee = Number(tx.fee) || 0;

      totalSales += grandTotal;
      totalDiscount += discount;
      totalServiceFee += serviceFee;
      totalFee += fee;

      const dKey = ymd(tx.createdAt);
      if (!dailySales[dKey]) {
        dailySales[dKey] = {
          totalSales: 0,
          totalProfit: 0,
          serviceFees: 0,
          fees: 0,
          expenses: 0,
          refunds: 0,
          transactions: 0,
        };
      }
      dailySales[dKey].totalSales += grandTotal;
      dailySales[dKey].serviceFees += serviceFee;
      dailySales[dKey].fees += fee;
      dailySales[dKey].transactions += 1;

      if (tx.patient_id === "walk-in") walkInCount++;
      else registeredPatientCount++;

      // --- Refunds embedded with the transaction (impact per refund date) ---
      if (Array.isArray(tx.refunds)) {
        for (const rf of tx.refunds) {
          const rKey = ymd(rf.createdAt);
          const refundTotal = Number(rf.refundTotal || 0);
          const refundCost = Number(rf.refundCostTotal || 0);
          const refundProfit = Number(rf.refundProfitTotal || 0);

          totalRefundsAmount += refundTotal;
          totalRefundsCost += refundCost;
          totalRefundsProfitAdjustment += refundProfit;

          if (!dailySales[rKey]) {
            dailySales[rKey] = {
              totalSales: 0,
              totalProfit: 0,
              serviceFees: 0,
              fees: 0,
              expenses: 0,
              refunds: 0,
              transactions: 0,
            };
          }
          dailySales[rKey].refunds += refundTotal;
          dailySales[rKey].totalProfit -= refundProfit;
        }
      }

      // --- Items: compute revenue/cost/profit ---
      let itemsCost = 0;
      let itemsRevenue = 0;

      if (Array.isArray(tx.items)) {
        for (const item of tx.items) {
          const qty = Number(item.quantity) || 0;
          const retailPrice = Number(item.retailPrice) || 0;
          const purchasePrice = Number(item.purchasePrice) || 0;
          const packing = Number(item.product_packing || 1);
          const unitType = item.unitType || "product";

          const lineRevenue =
            item.totalPrice !== undefined
              ? Number(item.totalPrice) || 0
              : (unitType === "product"
                ? retailPrice * qty
                : (packing > 0 ? (retailPrice / packing) * qty : retailPrice * qty));

          const lineCost =
            unitType === "product"
              ? purchasePrice * qty
              : (packing > 0 ? (purchasePrice / packing) * qty : purchasePrice * qty);

          itemsRevenue += lineRevenue;
          itemsCost += lineCost;

          const pKey = `${item.stock_id}_${item.batchNumber || "N/A"}`;
          if (!productSales[pKey]) {
            productSales[pKey] = {
              product_name: item.product_name || "Unknown",
              batchNumber: item.batchNumber || "N/A",
              quantitySold: 0,
              revenue: 0,
              cost: 0,
              profit: 0,
              unitType,
            };
          }
          productSales[pKey].quantitySold += qty;
          productSales[pKey].revenue += lineRevenue;
          productSales[pKey].cost += lineCost;
          productSales[pKey].profit = productSales[pKey].revenue - productSales[pKey].cost;
        }
      }

      const txProfit = itemsRevenue - itemsCost;
      totalCost += itemsCost;
      totalProfit += txProfit;
      dailySales[dKey].totalProfit += txProfit;
    }

    // ---- Expenses in the same inclusive window ----
    const expResp = await dbExpenses.query("expenses/byDateRange", {
      startkey: [scopeId, format(start, "yyyy-MM-dd")],
      endkey: [scopeId, format(end, "yyyy-MM-dd")], // inclusive end
      group: true,
      group_level: 2,
      reduce: true,
      inclusive_end: true,
    });

    const dailyExpenses = {};
    for (const row of expResp.rows || []) {
      const date = row.key[1];
      const value = Number(row.value) || 0;
      dailyExpenses[date] = value;
      totalExpenses += value;
    }

    // Merge expenses into daily buckets, also create buckets for expense-only days
    for (const [date, value] of Object.entries(dailyExpenses)) {
      if (!dailySales[date]) {
        dailySales[date] = {
          totalSales: 0,
          totalProfit: 0,
          serviceFees: 0,
          fees: 0,
          expenses: 0,
          refunds: 0,
          transactions: 0,
        };
      }
      dailySales[date].expenses += value;
    }

    const bestSellingProducts = Object.values(productSales).sort((a, b) => b.quantitySold - a.quantitySold);

    return res.status(200).json({
      totalSales,
      totalCost,
      totalProfit,
      totalServiceFee,
      totalFee,
      numberOfTransactions: transactions.length,
      totalDiscount,
      walkInCount,
      registeredPatientCount,
      totalExpenses,
      totalRefundsAmount,
      totalRefundsCost,
      totalRefundsProfitAdjustment,
      netSales: Math.max(0, totalSales - totalRefundsAmount),
      netProfit: Math.round(totalProfit - totalExpenses - totalRefundsProfitAdjustment),
      bestSellingProducts,
      patientSummary,
      dailySales,
    });
  } catch (err) {
    console.error("Error calculating transaction statistics:", err);
    logError("TRANSACTION CONTROLLER - CALCULATE STATISTICS: ", err);
    return res.status(500).json({ message: "Internal server error" });
  }
};

// ---------------------------------------------------------------- Laboratory balances
const COLLECT_KEY_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * POST /transactions/:id/collect — record money received against a lab visit's outstanding balance.
 * Body: { amount, method?, paymentRef?, clientRequestId }
 *
 * The payment is appended to the visit in ONE document write (retried on a concurrent change), so two desks can never
 * collect more than is owed, and the same submission sent twice is recorded once. Nothing taken at billing is touched.
 */
const collectBalance = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const { amount, method = "cash", paymentRef = "", clientRequestId = "" } = req.body || {};
    const key = `${clientRequestId}`.trim().toLowerCase();
    if (!COLLECT_KEY_RE.test(key)) return res.status(400).json({ message: "A payment request id is required." });
    if (typeof amount !== "number" || !Number.isFinite(amount) || balance.r2(amount) <= 0) {
      return res.status(400).json({ message: "Enter the amount received.", code: "INVALID_AMOUNT" });
    }
    if (!isTenderMethod(method)) return res.status(400).json({ message: "Choose how the money was received." });
    const money = balance.r2(amount);

    for (let attempt = 0; attempt < 5; attempt += 1) {
      let tx;
      try { tx = await dbTransactions.get(req.params.id); }
      catch (e) { if (e.status === 404) return res.status(404).json({ message: "Transaction not found." }); throw e; }
      if ((tx.adminId || tx.admin) !== adminId) return res.status(404).json({ message: "Transaction not found." });
      if (!balance.canHandleLabBilling(req.user, tx)) return res.status(403).json({ message: "You are not allowed to collect payment for this visit." });

      const already = balance.collectionsOf(tx).find((c) => c.id === key);
      if (already) {
        if (balance.r2(already.amount) !== money) return res.status(409).json({ message: "This payment was already recorded with a different amount. Reload and check the balance.", code: "PAYMENT_KEY_REUSED" });
        return res.status(200).json({ message: "Payment already recorded (duplicate request ignored)", transaction: tx, duplicate: true });
      }
      if (!balance.hasBalance(tx)) return res.status(400).json({ message: "This visit has no outstanding balance to collect.", code: "NO_BALANCE" });
      if (tx.status !== "paid") return res.status(400).json({ message: "This fee was voided, deleted or refunded. No payment can be recorded.", code: "NOT_COLLECTABLE" });
      const due = balance.outstandingOf(tx);
      if (due <= 0) return res.status(400).json({ message: "Nothing is outstanding on this visit.", code: "NO_BALANCE" });
      if (money > due) return res.status(400).json({ message: `Only ${due} is outstanding on this visit.`, code: "OVERPAYMENT", outstanding: due });

      const now = new Date().toISOString();
      const entry = {
        id: key, amount: money, method,
        ref: method !== "cash" ? `${paymentRef || ""}`.trim().slice(0, 100) : "",
        receivedAt: now,
        receivedBy: {
          _id: req.user._id,
          name: req.user.name || req.user.fullName || req.user.username || "",
          username: req.user.username || req.user.email || "",
          staffRole: req.user.role === "admin" ? null : (req.user.staffRole || "receptionist"),
        },
      };
      const collections = [...balance.collectionsOf(tx), entry];
      const updated = { ...tx, collections, collectedLater: balance.sumCollections(collections), updatedAt: now };
      updated.paymentStatus = balance.outstandingOf(updated) > 0 ? "partial" : tx.balance.settledStatus || "paid";
      try {
        const put = await dbTransactions.put(updated);
        if (put && put.rev) updated._rev = put.rev;
      } catch (e) {
        if (e.status === 409 || e.statusCode === 409) continue;      // changed under us: read again and re-check
        throw e;
      }
      await appendAudit({
        adminId, user: req.user, action: "transaction.collect",
        target: { type: "transaction", id: updated._id, ref: updated.receiptNumber || "" },
        before: { outstanding: due }, after: { outstanding: balance.outstandingOf(updated) },
        meta: { amount: money, method },
      });
      // The payment's own day gains the money; the visit's day shows less outstanding.
      await invalidateMoneyDays(updated);
      eventBus.broadcast("transactions");
      return res.status(200).json({ message: "Payment recorded", transaction: updated });
    }
    return res.status(409).json({ message: "The visit changed while saving. Please try again." });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - COLLECT: ", err.message);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * GET /transactions/outstanding?receipt=T-12-2026 — find a visit by its receipt number to collect its balance, whichever
 * desk account billed it (the ledger and its search show a receptionist only their own collections).
 */
const findByReceipt = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const receipt = `${req.query.receipt || ""}`.trim().toLowerCase();
    if (receipt.length < 3) return res.status(400).json({ message: "Enter the receipt number printed on the slip." });
    const resp = await dbTransactions.query("transactions/facets", {
      startkey: [adminId, `r:${receipt}`], endkey: [adminId, `r:${receipt}`, {}], reduce: false, include_docs: true,
    });
    const transactions = resp.rows
      .map((r) => r.doc)
      .filter(Boolean)
      .filter((t) => balance.canHandleLabBilling(req.user, t) && (t.category?.code === "laboratory" || (t.fee?.tests || []).length > 0));
    return res.status(200).json({ transactions });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - FIND BY RECEIPT: ", err.message);
    return res.status(500).json({ message: err.message });
  }
};

/**
 * GET /transactions/:id/report-link — the link printed as a QR code on a laboratory receipt. Only for the people who
 * handle that receipt (utils/balance · canHandleLabBilling). The link identifies the order; it grants nothing by itself:
 * payment and release are checked on every download.
 */
const getReportLink = async (req, res) => {
  try {
    const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    let tx;
    try { tx = await dbTransactions.get(req.params.id); }
    catch (e) { if (e.status === 404) return res.status(404).json({ message: "Transaction not found." }); throw e; }
    if ((tx.adminId || tx.admin) !== adminId) return res.status(404).json({ message: "Transaction not found." });
    if (!(tx.category?.code === "laboratory" || (tx.fee?.tests || []).length > 0)) return res.status(400).json({ message: "Only laboratory receipts carry a report link." });
    if (!balance.canHandleLabBilling(req.user, tx)) return res.status(403).json({ message: "You are not allowed to print this report link." });

    const lm = getLmServices();
    if (!lm || !lm.reportLinks) return res.status(503).json({ message: "The laboratory module is not available." });
    const settings = await dbSettings.query("settings/byUserId", { key: adminId, include_docs: true });
    const { base, source } = reportBase({ configured: settings.rows[0]?.doc?.reportBaseUrl });
    if (!base) return res.status(503).json({ message: "This computer has no network address yet. Set the report link web address." });
    const token = await lm.reportLinks.tokenFor({ hospitalId: adminId, txId: tx._id });
    return res.status(200).json({ url: reportUrlFor(base, tx._id, token), source });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - REPORT LINK: ", err.message);
    return res.status(500).json({ message: "Could not create the report link." });
  }
};

/**
 * Mark a collection as RECEIVED / handed over to the patient (after the receipt is printed and the
 * reception clicks Done). Records handedOver + who + when on the transaction.
 */
const markReceived = async (req, res) => {
  try {
    const adminScopeId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const { id } = req.params;
    if (!id) return res.status(400).json({ message: "Transaction ID is required." });

    let transaction;
    try { transaction = await dbTransactions.get(id); }
    catch (e) { return res.status(404).json({ message: "Transaction not found." }); }

    const txAdminId = transaction.adminId || transaction.admin;
    if (!txAdminId || txAdminId !== adminScopeId) {
      return res.status(403).json({ message: "Not authorized for this transaction." });
    }
    // The reply carries the whole visit: not for another account's laboratory order.
    if (!balance.canSeeLabVisit(req.user, transaction)) {
      return res.status(403).json({ message: "Not authorized for this transaction." });
    }

    transaction.handedOver = true;
    transaction.handedOverAt = new Date().toISOString();
    transaction.handedOverBy = { id: req.user._id || req.user.id || "", name: req.user.name || req.user.username || "" };
    transaction.updatedAt = new Date().toISOString();
    await dbTransactions.put(transaction);

    res.status(200).json({ message: "Collection marked as received", transaction });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - MARK RECEIVED: ", err.message);
    res.status(500).json({ message: "Error marking collection received", error: err.message });
  }
};

// Record an Emergency patient's outcome for the Daily Progress Report (Sent home / Admitted / Referred /
// Expired). Cleared with "". Any hospital user (MS / Accountant / receptionist) can set it.
const setOutcome = async (req, res) => {
  try {
    const adminScopeId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const { id } = req.params;
    const outcome = (req.body?.outcome || "").trim();
    const allowed = ["", "sent_home", "admitted", "referred", "expired"];
    if (!allowed.includes(outcome)) return res.status(400).json({ message: "Invalid outcome." });

    let transaction;
    try { transaction = await dbTransactions.get(id); }
    catch (e) { return res.status(404).json({ message: "Transaction not found." }); }

    const txAdminId = transaction.adminId || transaction.admin;
    if (!txAdminId || txAdminId !== adminScopeId) return res.status(403).json({ message: "Not authorized for this transaction." });

    transaction.outcome = outcome || null;
    transaction.updatedAt = new Date().toISOString();
    await dbTransactions.put(transaction);
    invalidateRollup(txAdminId, transaction.createdAt);
    return res.status(200).json({ message: "Outcome updated", outcome: transaction.outcome });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - SET OUTCOME: ", err.message);
    return res.status(500).json({ message: "Error updating outcome", error: err.message });
  }
};

// Set / correct an Emergency patient's triage level (P1..P5) for the Daily Progress Report. Cleared with "".
const setEmergencyLevel = async (req, res) => {
  try {
    const adminScopeId = req.user.role === "admin" ? req.user._id : req.user.adminId;
    const { id } = req.params;
    const level = (req.body?.level || "").trim().toUpperCase();
    const allowed = ["", "P1", "P2", "P3", "P4", "P5"];
    if (!allowed.includes(level)) return res.status(400).json({ message: "Invalid level." });

    let transaction;
    try { transaction = await dbTransactions.get(id); }
    catch (e) { return res.status(404).json({ message: "Transaction not found." }); }

    const txAdminId = transaction.adminId || transaction.admin;
    if (!txAdminId || txAdminId !== adminScopeId) return res.status(403).json({ message: "Not authorized for this transaction." });

    transaction.emergencyLevel = level || null;
    transaction.updatedAt = new Date().toISOString();
    await dbTransactions.put(transaction);
    invalidateRollup(txAdminId, transaction.createdAt);
    return res.status(200).json({ message: "Level updated", emergencyLevel: transaction.emergencyLevel });
  } catch (err) {
    logError("TRANSACTION CONTROLLER - SET LEVEL: ", err.message);
    return res.status(500).json({ message: "Error updating level", error: err.message });
  }
};

module.exports = {
  createTransaction,
  setOutcome,
  setEmergencyLevel,
  createPendingTransaction,
  getTransactionsByStatus,
  getAllTransactions,
  getPendingOrders,
  getTransactionsReport,
  removePendingTransaction,
  deleteTransaction,
  calculateTransactionStatistics,
  markReceived,
  collectBalance,
  findByReceipt,
  getReportLink,
  voidTransaction,
  getQueue,
  updateQueueStatus,
};