/**
 * @module LM/Dashboard
 * Read-only statistics for the laboratory technician (work queues, today and the last 7 days) and the Super
 * Admin (everything the technician sees, plus 30-day totals, a 14-day daily series, activity per user,
 * configuration completeness and backup health).
 *
 * Nothing here writes. There are NO prices and no result values in any figure: only counts, names of
 * accounts and times. Activity is counted from the append-only audit trail (so a number can always be traced
 * to real entries); queue sizes come from the live documents.
 */
const DAY_MS = 24 * 3600 * 1000;
const MAX_AUDIT_ROWS = 20000;
const MAX_QUEUE_ROWS = 5000;
const SERIES_DAYS = 14;
const TREND_DAYS = 7;                    // the bar chart every laboratory user sees
const RECENT_ORDERS = 8;
const NEEDS_SAMPLE = ["awaiting_sample", "partial_samples"];

/** Audit action -> the figure it feeds. */
const ACTIVITY = {
  "sample.register": "samplesRegistered",
  "sample.receive": "samplesReceived",
  "sample.reject": "samplesRejected",
  "result.submit": "resultsSubmitted",
  "result.correction.submit": "correctionsSubmitted",
  "report.approve": "approvalsRecorded",
  "report.generate": "reportsGenerated",
  "report.publish": "reportsPublished",
  "report.confirm": "receiptsConfirmed",
};
const FIGURES = ["ordersReceived", ...Object.values(ACTIVITY)];
const zero = () => Object.fromEntries(FIGURES.map((k) => [k, 0]));

const startOfDay = (d) => { const x = new Date(d); x.setHours(0, 0, 0, 0); return x; };
const dayKey = (d) => {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, "0")}-${String(x.getDate()).padStart(2, "0")}`;
};

const HEAVY_CACHE_MS = 10 * 60 * 1000;   // a laboratory change clears the cache at once (below); this only bounds how long an unchanged figure is reused

const createDashboardService = ({ store, reports, backup, recovery, results, now = () => new Date() }) => {
  // Cache of the two big reads (shared by concurrent callers), keyed by hospital and range. A failure is never cached.
  const heavy = new Map();
  // Any real laboratory write (order, sample, result, report...) or an audit entry the figures count makes the cache stale; a login does not.
  let stamp = 0;
  // After a change, rebuild the figures in the background a few seconds later, so the next person to open the dashboard does not wait.
  const seen = new Set(); let timer = null; let refreshing = false;
  const refreshSoon = () => {
    if (timer || !seen.size) return;
    timer = setTimeout(async () => {
      timer = null;
      if (refreshing) return;
      refreshing = true;
      try { for (const h of [...seen]) await overviewRef({ hospitalId: h, admin: false }); } catch (e) { /* best effort */ } finally { refreshing = false; }
    }, 4000);
    if (timer.unref) timer.unref();
  };
  let overviewRef = async () => null;

  // ---- the audit trail and the order times, read ONCE and then kept current from the writes themselves ----
  // (Re-reading ~20,000 documents on every load was the slow part.) State per hospital: everything since `from`.
  const live = { audit: new Map(), orders: new Map() };
  // Only two small, named facts are kept from `detail` (never the rest, to keep this cache light): who performed a sample
  // (sample.register) and who verified a report (report.approve) — the dashboard's technician/pathologist breakdowns.
  const lightAudit = (d) => ({
    id: d._id, at: d.at, action: d.action, actor: d.actor ? { id: d.actor.id, name: d.actor.name, role: d.actor.role } : null,
    performedBy: d.action === "sample.register" ? (d.detail && d.detail.performedBy) || null : undefined,
    pathologist: d.action === "report.approve" ? (d.detail && d.detail.pathologist) || null : undefined,
  });
  const lightOrder = (d) => ({ id: d._id, orderedAt: d.orderedAt || d.lmsCreatedAt || "", cancelled: d.status === "cancelled" });
  if (store && typeof store.onWrite === "function") {
    store.onWrite((d) => {
      if (!d || !d.hospitalId) return;
      if (d.type === "lms_audit" && ACTIVITY[d.action] && d.at) {
        const st = live.audit.get(d.hospitalId);
        if (st) { if (st.loading) st.pending.push(d); else st.map.set(d._id, lightAudit(d)); }
      } else if (d.type === "lms_order") {
        const st = live.orders.get(d.hospitalId);
        if (st) { if (st.loading) st.pending.push(d); else st.map.set(d._id, lightOrder(d)); }
      }
    });
  }
  /** Make sure the state covers `since`; returns it. Loads from the database only the first time (or when a longer range is asked). */
  const ensureLive = async (kind, hospitalId, since, loader) => {
    let st = live[kind].get(hospitalId);
    if (st && st.loading) await st.loading;
    st = live[kind].get(hospitalId);
    if (st && st.from <= since.toISOString()) return st;
    const next = { from: since.toISOString(), map: new Map(), pending: [], truncated: false, loading: null };
    live[kind].set(hospitalId, next);
    next.loading = (async () => {
      const r = await loader(since, new Date(now().getTime() + 1000));
      next.truncated = r.truncated;
      for (const x of r.items) next.map.set(x.id, x);
      for (const d of next.pending) next.map.set(d._id, kind === "audit" ? (ACTIVITY[d.action] ? lightAudit(d) : null) : lightOrder(d));
      for (const [k, v] of [...next.map]) if (!v) next.map.delete(k);
      next.pending = [];
    })();
    try { await next.loading; } catch (e) { live[kind].delete(hospitalId); throw e; } finally { next.loading = null; }
    return next;
  };
  const prune = (st, since) => { if (st.map.size > 60000) for (const [k, v] of st.map) if ((v.at || v.orderedAt || "") < since) st.map.delete(k); };
  if (store && typeof store.onWrite === "function") store.onWrite((d) => { if (d && (d.type === "lms_audit" ? ACTIVITY[d.action] : d.type !== "lms_event")) { stamp += 1; refreshSoon(); } });
  const cached = (key, load) => {
    const ver = typeof store.onWrite === "function" ? stamp : Math.random();
    const hit = heavy.get(key);
    if (hit && hit.ver === ver && Date.now() - hit.at < HEAVY_CACHE_MS) return hit.p;
    const p = load();
    heavy.set(key, { at: Date.now(), ver, p });
    p.catch(() => { if (heavy.get(key) && heavy.get(key).p === p) heavy.delete(key); });
    if (heavy.size > 50) for (const k of heavy.keys()) { if (Date.now() - heavy.get(k).at >= HEAVY_CACHE_MS) heavy.delete(k); }
    return p;
  };
  const countRange = async (view, hospitalId, status) => {
    const rows = await store.query(view, { startkey: [hospitalId, status], endkey: [hospitalId, status, {}], limit: MAX_QUEUE_ROWS });
    return rows.length;
  };

  const queues = async (hospitalId) => {
    const samples = {};
    for (const s of ["collected", "received", "processing"]) samples[s] = await countRange("samplesByStatus", hospitalId, s);
    const results = {
      drafts: await countRange("resultsByStatus", hospitalId, "draft"),
      openCorrections: await countRange("resultsByStatus", hospitalId, "correcting"),
    };
    const stages = { awaiting_approval: 0, approved: 0, generated: 0, published: 0, viewed: 0, confirmed: 0 };
    const rows = await reports.worklist({ hospitalId, stage: "all", limit: 500 });
    for (const r of rows) if (Object.prototype.hasOwnProperty.call(stages, r.stage)) stages[r.stage] += 1;
    // `superseded` reports (outdated by a correction) are work for the laboratory, not a finished state.
    const outdated = rows.filter((r) => r.outdated).length;
    return {
      samples, results, reports: stages, outdatedReports: outdated,
      needsAction: {
        toApprove: stages.awaiting_approval,
        toGenerate: stages.approved,
        toPublish: stages.generated,
        waitingForReception: stages.published + stages.viewed,
      },
      capped: rows.length >= 500,
    };
  };

  /** The latest orders (newest first). Walk-ins and cancelled orders cannot be sampled, so they are not "work". */
  const latestOrders = async (hospitalId) => {
    const rows = await store.query("ordersByTime", { startkey: [hospitalId, {}], endkey: [hospitalId], descending: true, include_docs: true, limit: 200 });
    return rows.map((r) => r.doc).filter((d) => d && d.hospitalId === hospitalId);
  };

  /**
   * The front of the pipeline, which the report queues cannot see: orders still waiting for a sample, and tests whose sample is in
   * but whose result has not been started. Drafts and corrections are the NEXT step (counted in `queues.results`), so a test is
   * never in two steps. Together they are the list the Results page shows.
   */
  const work = async (hospitalId, latest) => {
    const live = latest.filter((o) => o.status !== "cancelled" && !o.walkIn && o.patient && o.patient.patientRef);
    const awaitingSample = live.filter((o) => (o.tests || []).some((l) => NEEDS_SAMPLE.includes(l.lineStatus || "awaiting_sample"))).length;
    let readyForResult = 0; let readyOrders = 0;
    if (results) {
      const waiting = await results.waiting({ hospitalId, limit: 100 });
      readyOrders = waiting.filter((o) => o.lines.some((l) => l.resultStatus === "none")).length;
      readyForResult = waiting.reduce((n, o) => n + o.lines.filter((l) => l.resultStatus === "none").length, 0);
    }
    return { awaitingSample, readyForResult, readyOrders };
  };

  const recentList = (latest) => latest.filter((o) => o.status !== "cancelled").slice(0, RECENT_ORDERS).map((o) => ({
    transactionId: o.hmsTransactionId, orderNumber: o.hmsOrderNumber, token: o.hmsTokenNumber ?? null, orderedAt: o.orderedAt || null,
    patientName: (o.patient && o.patient.name) || "Walk-in", patientRef: (o.patient && o.patient.patientRef) || "", status: o.status,
    lines: (o.tests || []).map((l) => ({ lineNo: l.lineNo, name: l.name, lineStatus: l.lineStatus || "awaiting_sample" })),
  }));

  const activity = async (hospitalId, since, until) => {
    const rows = await store.query("auditByTime", {
      startkey: [hospitalId, since.toISOString()], endkey: [hospitalId, until.toISOString()], include_docs: true, limit: MAX_AUDIT_ROWS,
    });
    return { docs: rows.map((r) => r.doc).filter(Boolean), truncated: rows.length >= MAX_AUDIT_ROWS };
  };

  const ordersSince = async (hospitalId, since, until) => {
    const rows = await store.query("ordersByTime", {
      startkey: [hospitalId, since.toISOString()], endkey: [hospitalId, until.toISOString()], include_docs: true, limit: MAX_AUDIT_ROWS,
    });
    return rows.map((r) => r.doc).filter((d) => d && d.status !== "cancelled");
  };

  const liveActivity = async (hospitalId, since, until) => {
    const st = await ensureLive("audit", hospitalId, since, async (s, u) => { const r = await activity(hospitalId, s, u); return { truncated: r.truncated, items: r.docs.filter((d) => ACTIVITY[d.action]).map(lightAudit) }; });
    prune(st, since.toISOString());
    const a = since.toISOString(); const z = until.toISOString();
    return { docs: [...st.map.values()].filter((e) => e.at >= a && e.at <= z), truncated: st.truncated };
  };
  const liveOrders = async (hospitalId, since, until) => {
    const st = await ensureLive("orders", hospitalId, since, async (s, u) => { const r = await ordersSince(hospitalId, s, u); return { truncated: false, items: r.map(lightOrder) }; });
    prune(st, since.toISOString());
    const a = since.toISOString(); const z = until.toISOString();
    return [...st.map.values()].filter((o) => !o.cancelled && o.orderedAt >= a && o.orderedAt <= z);
  };

  const configHealth = async (hospitalId) => {
    const out = {};
    for (const [type, key] of [["lms_test", "tests"], ["lms_category", "categories"], ["lms_template", "templates"], ["lms_sample_type", "sampleTypes"]]) {
      const rows = await store.query("configByType", { startkey: [hospitalId, type], endkey: [hospitalId, type, {}], include_docs: true });
      const docs = rows.map((r) => r.doc).filter(Boolean);
      out[key] = { total: docs.length, active: docs.filter((d) => d.active).length };
    }
    out.readyForWork = out.tests.active > 0 && out.sampleTypes.active > 0;
    return out;
  };

  /**
   * @param {{hospitalId:string, admin?:boolean}} p  `admin: true` adds the Super Admin sections.
   */
  const overview = async ({ hospitalId, admin = false }) => {
    seen.add(hospitalId);
    const at = now();
    const todayStart = startOfDay(at);
    const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);
    const monthStart = new Date(todayStart.getTime() - 29 * DAY_MS);
    const seriesStart = new Date(todayStart.getTime() - (SERIES_DAYS - 1) * DAY_MS);
    const farthest = admin ? new Date(Math.min(monthStart.getTime(), seriesStart.getTime())) : weekStart;
    const upper = new Date(at.getTime() + 1000);

    const [q, act, orders, latest] = await Promise.all([cached(`q|${hospitalId}`, () => queues(hospitalId)), liveActivity(hospitalId, farthest, upper), liveOrders(hospitalId, farthest, upper), latestOrders(hospitalId)]);
    q.work = await cached(`w|${hospitalId}`, () => work(hospitalId, latest));

    const periods = { today: zero(), last7Days: zero(), last30Days: zero() };
    const series = new Map();
    const bump = (figure, time) => {
      const t = new Date(time).getTime();
      if (!Number.isFinite(t)) return;
      if (t >= todayStart.getTime()) periods.today[figure] += 1;
      if (t >= weekStart.getTime()) periods.last7Days[figure] += 1;
      if (t >= monthStart.getTime()) periods.last30Days[figure] += 1;
      if (t >= (admin ? seriesStart : weekStart).getTime()) {
        const k = dayKey(t);
        if (!series.has(k)) series.set(k, { date: k, ordersReceived: 0, samplesRegistered: 0, resultsSubmitted: 0, reportsPublished: 0 });
        const row = series.get(k);
        if (figure in row) row[figure] += 1;
      }
    };
    for (const o of orders) bump("ordersReceived", o.orderedAt || o.lmsCreatedAt);
    const perUser = new Map();
    const perTechnician = new Map();
    const perPathologist = new Map();
    for (const e of act.docs) {
      const figure = ACTIVITY[e.action];
      if (!figure) continue;
      bump(figure, e.at);
      if (admin && new Date(e.at).getTime() >= weekStart.getTime()) {
        const key = (e.actor && (e.actor.id || e.actor.name)) || "unknown";
        const row = perUser.get(key) || { name: (e.actor && e.actor.name) || "", role: (e.actor && e.actor.role) || "", actions: 0 };
        row.actions += 1;
        perUser.set(key, row);
        if (e.performedBy && e.performedBy.name) {
          const pk = e.performedBy.code || e.performedBy.name;
          const prow = perTechnician.get(pk) || { name: e.performedBy.name, tests: 0 };
          prow.tests += 1; perTechnician.set(pk, prow);
        }
        if (e.pathologist && e.pathologist.name) {
          const pk = e.pathologist.code || e.pathologist.name;
          const prow = perPathologist.get(pk) || { name: e.pathologist.name, tests: 0 };
          prow.tests += 1; perPathologist.set(pk, prow);
        }
      }
    }

    const dayRows = (n) => {
      const out = [];
      for (let i = n - 1; i >= 0; i -= 1) {
        const k = dayKey(todayStart.getTime() - i * DAY_MS);
        out.push(series.get(k) || { date: k, ordersReceived: 0, samplesRegistered: 0, resultsSubmitted: 0, reportsPublished: 0 });
      }
      return out;
    };
    const data = {
      generatedAt: at.toISOString(),
      queues: q,
      trend: dayRows(TREND_DAYS),            // last 7 days, oldest first, today last: for every laboratory user
      recent: admin ? [] : recentList(latest),   // patient names are technician work: the Super Admin sees counts only
      today: periods.today,
      last7Days: periods.last7Days,
      truncated: act.truncated,
    };
    if (!admin) return data;

    const days = dayRows(SERIES_DAYS);
    const overviewBackup = backup ? backup.getOverview() : null;
    return {
      ...data,
      last30Days: periods.last30Days,
      daily: days,
      activityByUser: [...perUser.values()].sort((a, b) => b.actions - a.actions).slice(0, 20),
      // Who performed which tests (sample registration) and who verified which reports (approval), last 7 days.
      performedByTechnician: [...perTechnician.values()].sort((a, b) => b.tests - a.tests).slice(0, 20),
      verifiedByPathologist: [...perPathologist.values()].sort((a, b) => b.tests - a.tests).slice(0, 20),
      configuration: await configHealth(hospitalId),
      // Background recovery: `unresolved` > 0 means an operation could not be completed automatically (see the audit trail).
      recovery: recovery && recovery.overview ? await recovery.overview(hospitalId) : null,
      backup: overviewBackup ? {
        healthy: overviewBackup.healthy, warnings: overviewBackup.warnings,
        lastBackupAt: overviewBackup.status && overviewBackup.status.lastBackupAt || null,
        lastRestoreTest: overviewBackup.status && overviewBackup.status.lastRestoreTest || null,
      } : null,
    };
  };

  overviewRef = overview;
  return { overview };
};

module.exports = { createDashboardService, ACTIVITY };
