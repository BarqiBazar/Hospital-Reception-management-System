const { v4: uuidv4 } = require("uuid");
const { startOfDay, endOfDay, parseISO, format, addDays, compareAsc } = require("date-fns");

const { generateTransactionRef, generateTokenNumber } = require("../utils/helpers");
const { QUEUE_STATES, matchesFilter, canVoidTransaction } = require("../utils/txPolicy");
const { isOpdAllowed } = require("../utils/opdScope");
const { logError } = require("../utils/logger");
const { dbPatients, dbProducts, dbTransactions, dbStock, dbExpenses, dbRefund } = require("../db/config");
const { createStockHistoryEntry } = require("./stockHistory.controller");
const eventBus = require("../utils/eventBus");
const rollup = require("../utils/rollup");

// Drop the affected day's precomputed rollup so reports recompute it fresh on next read (fire-and-forget).
const invalidateRollup = (adminId, createdAt) => {
  try { rollup.invalidateDay(adminId, rollup.localDay(createdAt)); } catch (e) { /* non-fatal */ }
  try { countCache.clear(); } catch (e) { /* non-fatal */ }
  try { windowCache.clear(); } catch (e) { /* non-fatal */ }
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
    fee = {}, // { base, tests[], discount, total }
    paymentMethod = "cash", // cash | bank_transfer | digital_wallet | health_card
    paymentStatus = "paid", // paid | unpaid | partial | health_card
    healthCard = null, // { number, beneficiary } — set for Health Card (program-paid) visits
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
  } = req.body;

  // Multi-tenant scope: always the admin id.
  const adminId = req.user.role === "admin" ? req.user._id : req.user.adminId;
  const createdByUser = {
    _id: req.user._id,
    role: req.user.role,
    name: req.user.name || req.user.fullName || req.user.username || "",
    adminId,
  };

  try {
    // ---- Normalize + validate the fee snapshot
    const base = Number(fee?.base) || 0;
    const tests = Array.isArray(fee?.tests)
      ? fee.tests.map((t) => ({ name: t?.name || "", price: Number(t?.price) || 0 }))
      : [];
    const testsTotal = tests.reduce((s, t) => s + (Number(t.price) || 0), 0);
    const discount = Number(fee?.discount) || 0;
    const total =
      fee?.total !== undefined && fee?.total !== null
        ? Number(fee.total) || 0
        : Math.max(0, base + testsTotal - discount);

    if (!category) {
      return res.status(400).json({ message: "A visit category is required." });
    }
    if (total < 0) {
      return res.status(400).json({ message: "Fee total cannot be negative." });
    }

    // OPD desk scoping: a receptionist may only collect under the OPD(s) they were assigned. Everyone
    // else (Super Admin, MS, Accountant) is unrestricted. Non-OPD collections (e.g. pure lab) pass.
    if (!isOpdAllowed(req.user, opd?.id)) {
      return res.status(403).json({ message: "You are not assigned to this OPD desk. Choose one of your assigned OPDs." });
    }

    // ---- Resolve patient snapshot (walk-in supported). Snapshot the fields the Out-Door Patient
    // Ticket prints, so the slip is complete even if the patient record later changes.
    let patientSnapshot = {
      patient_name: "Walk-in", patient_phone: "", patient_ref: "", patient_cnic: "",
      patient_father: "", patient_age: null, patient_gender: "",
      patient_type: "", patient_card: "", patient_card_holder: "", patient_card_relation: "", patient_district: "",
    };
    if (patient_id && patient_id !== "walk-in") {
      const pResp = await dbPatients.query("patients/byUserIdAndId", {
        key: [adminId, patient_id],
        include_docs: true,
      });
      if (!pResp.rows.length) {
        return res.status(404).json({ message: "Patient not found" });
      }
      const p = pResp.rows[0].doc;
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

    // ---- Server-side numbering (collision-safe across desks)
    const receiptNumber = orderNumber || (await generateTransactionRef());
    const today = new Date().toISOString().slice(0, 10);
    const finalToken =
      tokenNumber !== undefined && tokenNumber !== null && tokenNumber !== ""
        ? tokenNumber
        : await generateTokenNumber(adminId, opd?.id, today);

    const nowIso = new Date().toISOString();
    const transaction = {
      _id: uuidv4(),
      orderNumber: receiptNumber,
      receiptNumber,
      tokenNumber: finalToken,
      patient_id: patient_id || "walk-in",
      ...patientSnapshot,
      // --- Government-hospital fee-only fields (Phase 6) ---
      category,
      opd,
      doctor,
      fee: { base, tests, discount, total },
      subTotal: base + testsTotal,
      discount,
      grandTotal: total,
      paidAmount: paymentStatus === "paid" ? total : Number(req.body.paidAmount) || 0,
      paymentMethod,
      paymentStatus,
      // Health Card (program-paid) identifier snapshot; null for cash/bank/wallet visits.
      healthCard:
        paymentMethod === "health_card" && healthCard
          ? { number: healthCard.number || "", beneficiary: healthCard.beneficiary || "" }
          : null,
      status: "paid", // recorded financial entry; paymentStatus carries paid/unpaid/partial nuance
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

    await dbTransactions.put(transaction);
    invalidateRollup(adminId, nowIso);
    // Live-refresh: a new fee affects the queue, transactions list, dashboard, reports & closing.
    eventBus.broadcast("transactions");
    eventBus.broadcast("queue");

    return res.status(201).json({
      message: "Fee recorded successfully",
      transaction,
    });
  } catch (err) {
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
const COUNT_CAP = 5000;
const countCache = new Map(); // rangeKey -> { at, total, capped }
const COUNT_TTL_MS = 20_000;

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

const countFacetRange = async (startkey, endkey) => {
  const cacheKey = JSON.stringify([startkey, endkey]);
  const hit = countCache.get(cacheKey);
  if (hit && Date.now() - hit.at < COUNT_TTL_MS) return hit;

  const resp = await dbTransactions.query("transactions/facets", {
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
const sendFacetPage = async (res, { adminId, facet, page, rows, sortField, sortOrder, date, startDate, endDate }) => {
  const lo = date || startDate || "";
  const hi = date ? date + "￿" : (endDate ? endDate + "￿" : "￿");
  const startkey = [adminId, facet, lo];
  const endkey = [adminId, facet, hi];
  const descending = sortOrder === -1;

  const [count, pageResp] = await Promise.all([
    countFacetRange(startkey, endkey),
    dbTransactions.query("transactions/facets", {
      reduce: false,
      include_docs: true,
      startkey: descending ? endkey : startkey,
      endkey: descending ? startkey : endkey,
      descending,
      skip: page * rows,
      limit: rows,
    }),
  ]);

  const transactions = pageResp.rows.map((r) => r.doc).filter(Boolean);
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
const scanFacetRange = async (startkey, endkey, { descending, predicate, need, scanCap = 20000 }) => {
  const CHUNK = 500;
  const out = [];
  let skip = 0;
  let scanned = 0;
  let exhausted = false;

  while (out.length < need && scanned < scanCap && !exhausted) {
    const resp = await dbTransactions.query("transactions/facets", {
      reduce: false,
      include_docs: true,
      startkey: descending ? endkey : startkey,
      endkey: descending ? startkey : endkey,
      descending,
      skip,
      limit: CHUNK,
    });
    if (resp.rows.length < CHUNK) exhausted = true;
    skip += resp.rows.length;
    scanned += resp.rows.length;
    for (const r of resp.rows) if (r.doc && predicate(r.doc)) out.push(r.doc);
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
  const terms = q.split(/\s+/).filter(Boolean);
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
        const hay = [p.name, p.fatherHusbandName, p.patient_id, p.phone, p.cnic]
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
    // Only when this facet is the ONLY narrowing left — a category filter or a second facet still
    // needs the general path below, or it would be silently ignored.
    if (facet && !filter && !patientId && !category && sortField === "createdAt" && !(ownOnly && handover)) {
      return await sendFacetPage(res, { adminId, facet, page, rows, sortField, sortOrder, date, startDate, endDate });
    }

    // FAST PATH: default view (sorted by createdAt), no search/handover filter → page DB-side.
    // Only the requested page of LIGHT rows is materialised, and the total comes from the reduce.
    if (!filter && !handover && sortField === "createdAt" && !ownOnly && !patientId && !date && !startDate && !endDate) {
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
    let rangeResp;
    if (filter && !patientId && !category) {
      // TEXT SEARCH: resolved through the receipt-number facet + the patient search index, never by
      // reading the ledger. Any remaining narrowing (own collections, handover, a date window) is
      // applied below over this already-small result set.
      let list = await searchTransactions(adminId, filter);

      if (ownOnly) list = list.filter((t) => (t.createdBy || t.createdByUser?._id) === ownOnly);
      if (handover === "received") list = list.filter((t) => !!t.handedOver);
      else if (handover === "pending") list = list.filter((t) => !t.handedOver && (t.status || "") !== "delete");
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
        startkey: [adminId, patientId], endkey: [adminId, patientId, {}], reduce: false,
      });
    } else if (category) {
      // One CATEGORY over a date window — reads only that category's key-range (byCategoryDate index),
      // so an Emergency/Lab report never scans General/Specialist rows.
      const lo = date || startDate || "";
      const hi = date ? date : (endDate || "9999-12-31");
      rangeResp = await dbTransactions.query("transactions/byCategoryDate", {
        startkey: [adminId, category, lo], endkey: [adminId, category, hi + "￿"], reduce: false,
      });
    } else if (date) {
      // A single day — [adminId, "YYYY-MM-DD"] … prefix-matches that day's createdAt values.
      rangeResp = await dbTransactions.query(V, {
        startkey: [adminId, date], endkey: [adminId, date + "￿"], reduce: false,
      });
    } else if (startDate || endDate) {
      rangeResp = await dbTransactions.query(V, {
        startkey: [adminId, startDate || ""], endkey: [adminId, (endDate || "9999-12-31") + "￿"], reduce: false,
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
      const predicate = useHandoverRange
        ? (t) => (t.createdBy || t.createdByUser?._id) === ownOnly
        : (t) => (wantReceived ? !!t.handedOver : (!t.handedOver && (t.status || "") !== "delete"));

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
        reduce: false, include_docs: true,
      });
    } else {
      rangeResp = await dbTransactions.query(V, { startkey: rangeStart, endkey: rangeEnd, reduce: false });
    }
    // facets emits a null value + include_docs; the other views emit the document as the value.
    let list = rangeResp.rows.map((r) => r.value || r.doc).filter(Boolean);

    // patient / date already applied at the DB level above.
    if (ownOnly) list = list.filter((t) => (t.createdBy || t.createdByUser?._id) === ownOnly);

    if (handover === "received") list = list.filter((t) => !!t.handedOver);
    else if (handover === "pending") list = list.filter((t) => !t.handedOver && (t.status || "") !== "delete");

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
      transactions: paginated, totalTransactions, pageInfo: { page, rows, sortField, sortOrder },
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
    invalidateRollup(adminId, tx.createdAt);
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
      .filter((t) => t.opd && t.opd.id && t.tokenNumber != null && t.status !== "delete" && t.status !== "void");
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
      return await sendFacetPage(res, {
        adminId, facet: `s:${rawStatus}`, page, rows, sortField, sortOrder,
        date: "", startDate: sd, endDate: ed,
      });
    }

    // --- With a search term: resolve it through the indexes, then keep only this status.
    let transactions = (await searchTransactions(adminId, filter))
      .filter(tx => (tx.status || "").toLowerCase() === rawStatus);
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

    const start = startDate ? parseISO(startDate) : startOfDay(new Date());
    const end = endDate ? parseISO(endDate) : endOfDay(new Date());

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

    // ---- Text filter ----
    if (filter) {
      transactions = transactions.filter(
        tx =>
          tx?.orderNumber?.toLowerCase()?.includes(filter) ||
          tx?.patient_name?.toLowerCase()?.includes(filter) ||
          tx?.patient_phone?.toLowerCase()?.includes(filter) ||
          tx?.patient_ref?.toLowerCase()?.includes(filter) ||
          tx?._id?.toLowerCase()?.includes(filter)
      );
    }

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
          netSales: Math.max(0, totalGrandTotal - totalRefundsAmount),
          netProfit: Math.round(
            totalGrandTotal - totalRefundsProfitAdjustment - totalExpenses
          ),
        },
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
          netSales: Math.max(0, totalGrandTotal - totalRefundsAmount),
          netProfit: Math.round(
            totalGrandTotal - totalRefundsProfitAdjustment - totalExpenses
          ),
        },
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
  voidTransaction,
  getQueue,
  updateQueueStatus,
};