/**
 * Fixture for the Phase 5 tests: everything from Phase 4 plus a private file folder, report settings and the report
 * service, and helpers to bring a result to `submitted`. Fixtures only; nothing medical.
 */
const fs = require("fs");
const os = require("os");
const path = require("path");
const { createFileStore } = require("../../lm/files/fileStore");
const { createReportConfigService } = require("../../lm/config/reportConfig");
const { createReportService } = require("../../lm/reports/reportService");
const { registerRecoveryHandlers } = require("../../lm/recovery/handlers");
const p4 = require("./phase4Env");

const { H, admin, tech, GOOD } = p4;
const recep = { _id: "r-1", adminId: "admin-1", staffRole: "receptionist", name: "Recep One" };

/** Every text string drawn in a PDF made by pdfWriter (unescaped), in order. */
const pdfText = (buffer) => {
  const s = buffer.toString("latin1");
  const out = [];
  const re = /\(((?:\\.|[^\\()])*)\) Tj/g;
  let m;
  while ((m = re.exec(s))) out.push(m[1].replace(/\\([0-7]{3})/g, (_, o) => String.fromCharCode(parseInt(o, 8))).replace(/\\(.)/g, "$1"));
  return out;
};

const setup = async (opts = {}) => {
  const s = await p4.setup(opts);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "lm-p5-files-"));
  const files = createFileStore({ dir });
  const settings = createReportConfigService({ store: s.store, audit: s.audit });
  let generated = 0;
  const reports = createReportService({ store: s.store, audit: s.audit, orders: s.orders, results: s.results, tests: s.tests, categories: s.categories, templates: s.templates, files, settings, recovery: s.recovery, onGenerated: () => { generated += 1; }, onPublished: opts.onPublished, now: opts.now || (() => p4.FIXED), ...(opts.reportLink ? { reportLink: opts.reportLink } : {}), ...(opts.publicPrefix ? { publicPrefix: opts.publicPrefix } : {}), ...(opts.randomCode ? { randomCode: opts.randomCode } : {}) });
  if (s.recovery) registerRecoveryHandlers({ handlers: s.handlers, auditBuilders: s.auditBuilders, samples: s.samples, results: s.results, reports, orders: s.orders, fetchTransaction: opts.fetchTransaction || (async () => null) });
  const cleanup = async () => { await s.cleanup(); fs.rmSync(dir, { recursive: true, force: true }); };

  /** Bring a line to a submitted result (samples received, draft saved, submitted). Returns the result head view. */
  const submitted = async (txId = "tx-1", lineNo = 1, values = GOOD) => {
    const existing = await s.samples.listForOrder(H, `lms:order:${txId}`);
    if (!existing.length) await s.sample(txId, [1, 2], "received");
    const d = await s.draft(values, txId, lineNo);
    return (await s.results.submit({ ...s.ref(txId, lineNo), expectedRev: d.rev })).result;
  };
  const r = (txId = "tx-1", lineNo = 1, user = tech) => ({ hospitalId: H, user, txId, lineNo });
  return { ...s, dir, files, settings, reports, cleanup, submitted, r, generatedCount: () => generated };
};

module.exports = { ...p4, setup, pdfText, recep, admin, tech, H, GOOD };
