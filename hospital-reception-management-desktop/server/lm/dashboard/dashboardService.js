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

const createDashboardService = ({ store, reports, backup, recovery, results, now = () => new Date() }) => {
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
    const at = now();
    const todayStart = startOfDay(at);
    const weekStart = new Date(todayStart.getTime() - 6 * DAY_MS);
    const monthStart = new Date(todayStart.getTime() - 29 * DAY_MS);
    const seriesStart = new Date(todayStart.getTime() - (SERIES_DAYS - 1) * DAY_MS);
    const farthest = admin ? new Date(Math.min(monthStart.getTime(), seriesStart.getTime())) : weekStart;
    const upper = new Date(at.getTime() + 1000);

    const [q, act, orders, latest] = await Promise.all([queues(hospitalId), activity(hospitalId, farthest, upper), ordersSince(hospitalId, farthest, upper), latestOrders(hospitalId)]);
    q.work = await work(hospitalId, latest);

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
    for (const e of act.docs) {
      const figure = ACTIVITY[e.action];
      if (!figure) continue;
      bump(figure, e.at);
      if (admin && new Date(e.at).getTime() >= weekStart.getTime()) {
        const key = (e.actor && (e.actor.id || e.actor.name)) || "unknown";
        const row = perUser.get(key) || { name: (e.actor && e.actor.name) || "", role: (e.actor && e.actor.role) || "", actions: 0 };
        row.actions += 1;
        perUser.set(key, row);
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

  return { overview };
};

module.exports = { createDashboardService, ACTIVITY };
