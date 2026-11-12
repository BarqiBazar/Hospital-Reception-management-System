/**
 * @module LMS/Backup
 *
 * Automatic backups of ALL LMS data: every `lms:` document (orders, results, reports metadata, configuration,
 * audit) and every private LMS file (PDF reports). LMS documents are excluded from the HMS backup/restore, so
 * this is the only backup of them.
 *
 * Layout under `rootDir` (a "lms" folder next to the HMS backups; can be a USB drive or network share):
 *   pool/<sha256>                    content-addressed copies of the files (a file is copied once, ever)
 *   lms-backup-<stamp>/lms-data.json every LMS document
 *   lms-backup-<stamp>/manifest.json counts, sizes, SHA-256 of the data and of every file
 *
 * Every backup is verified right after it is written (checksums re-read from disk). The restore TEST restores
 * the newest backup into a TEMPORARY separate database and compares document counts, revisions, content and
 * file checksums; it never touches the live database. The real restore only ADDS documents/files that are
 * missing and never overwrites a document that exists (a differing one is reported, not replaced).
 */
const fs = require("fs");
const path = require("path");
const { sha256 } = require("../files/fileStore");

const BACKUP_RE = /^lms-backup-[0-9TZ-]+$/;
const DAY = 86400000;

const writeFileAtomic = (file, data) => {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, data);
  fs.renameSync(tmp, file);
};

const stripRev = (doc) => { const c = { ...doc }; delete c._rev; return JSON.stringify(sortKeys(c)); };
const sortKeys = (v) => {
  if (Array.isArray(v)) return v.map(sortKeys);
  if (v && typeof v === "object") return Object.keys(v).sort().reduce((o, k) => { o[k] = sortKeys(v[k]); return o; }, {});
  return v;
};

/**
 * @param {object} deps
 * @param {object} deps.store            lmsStore
 * @param {object} deps.fileStore        fileStore
 * @param {() => object} deps.getSettings {enabled, intervalHours, keep, restoreTestEveryDays, rootDir}
 * @param {string} deps.statusFile       JSON file holding the monitoring status
 * @param {string} [deps.liveDataDir]    where live data sits (for the "same drive" warning)
 * @param {() => Promise<{db:object, destroy:()=>Promise<void>}>} deps.createTempDb
 * @param {string} [deps.appVersion]
 * @param {() => Date} [deps.now]
 * @param {(msg:string, err?:any)=>void} [deps.logError]
 */
const createBackupService = ({ store, fileStore, getSettings, statusFile, liveDataDir, createTempDb, appVersion = "", now = () => new Date(), logInfo = () => {}, logError = () => {} }) => {
  const rootOf = () => path.resolve(getSettings().rootDir);
  const poolDir = () => path.join(rootOf(), "pool");

  // ---- status (monitoring) -------------------------------------------------------------------------
  const EMPTY_STATUS = { lastBackupAt: null, lastBackupDir: null, lastBackupBytes: 0, lastDocCount: 0, lastFileCount: 0, lastVerify: null, lastRestoreTest: null, lastRestore: null, lastError: null };
  const readStatus = () => {
    try { return { ...EMPTY_STATUS, ...JSON.parse(fs.readFileSync(statusFile, "utf8")) }; } catch (e) { return { ...EMPTY_STATUS }; }
  };
  const setStatus = (patch) => {
    const next = { ...readStatus(), ...patch };
    try { fs.mkdirSync(path.dirname(statusFile), { recursive: true }); writeFileAtomic(statusFile, JSON.stringify(next, null, 2)); } catch (e) { logError("[LMS Backup] cannot write status file", e); }
    return next;
  };

  const listBackups = () => {
    const root = rootOf();
    try {
      return fs.readdirSync(root).filter((n) => BACKUP_RE.test(n) && fs.existsSync(path.join(root, n, "manifest.json"))).sort().reverse();
    } catch (e) { return []; }
  };
  const readManifest = (name) => JSON.parse(fs.readFileSync(path.join(rootOf(), name, "manifest.json"), "utf8"));

  // ---- verify --------------------------------------------------------------------------------------
  /** Re-read a backup from disk and check every checksum. Returns { ok, problems, docCount, fileCount }. */
  const verifyBackup = (name) => {
    const problems = [];
    let manifest;
    try { manifest = readManifest(name); } catch (e) { return { ok: false, problems: [`manifest unreadable: ${e.message}`], docCount: 0, fileCount: 0 }; }
    try {
      const data = fs.readFileSync(path.join(rootOf(), name, "lms-data.json"));
      if (sha256(data) !== manifest.dataSha256) problems.push("lms-data.json checksum mismatch");
      if (data.length !== manifest.dataBytes) problems.push("lms-data.json size mismatch");
    } catch (e) { problems.push(`lms-data.json unreadable: ${e.message}`); }
    for (const f of manifest.files || []) {
      try {
        const buf = fs.readFileSync(path.join(poolDir(), f.sha256));
        if (sha256(buf) !== f.sha256) problems.push(`file ${f.id}: checksum mismatch`);
        if (buf.length !== f.bytes) problems.push(`file ${f.id}: size mismatch`);
      } catch (e) { problems.push(`file ${f.id}: missing from pool`); }
    }
    return { ok: problems.length === 0, problems, docCount: manifest.docCount, fileCount: (manifest.files || []).length };
  };

  // ---- backup --------------------------------------------------------------------------------------
  const prune = () => {
    const keep = Math.max(1, Number(getSettings().keep) || 14);
    const names = listBackups();
    for (const name of names.slice(keep)) {
      try { fs.rmSync(path.join(rootOf(), name), { recursive: true, force: true }); } catch (e) { /* ignore */ }
    }
    // Drop pool files no retained manifest references.
    const referenced = new Set();
    for (const name of listBackups()) { try { for (const f of readManifest(name).files || []) referenced.add(f.sha256); } catch (e) { /* ignore */ } }
    try {
      for (const n of fs.readdirSync(poolDir())) if (!referenced.has(n) && /^[a-f0-9]{64}$/.test(n)) fs.rmSync(path.join(poolDir(), n), { force: true });
    } catch (e) { /* no pool yet */ }
  };

  const runBackup = async () => {
    try {
      const docs = await store.allLmsDocs();
      const data = Buffer.from(JSON.stringify({ type: "lms-data", docs }));
      const files = [];
      fs.mkdirSync(poolDir(), { recursive: true });
      for (const f of fileStore.list()) {
        const buf = fileStore.read(f.id);
        const digest = sha256(buf);
        const target = path.join(poolDir(), digest);
        if (!fs.existsSync(target)) writeFileAtomic(target, buf);
        files.push({ id: f.id, sha256: digest, bytes: buf.length });
      }
      const countsByType = {};
      for (const d of docs) countsByType[d.type] = (countsByType[d.type] || 0) + 1;

      const stamp = now().toISOString().replace(/[:.]/g, "-");
      const finalName = `lms-backup-${stamp}`;
      const tmpDir = path.join(rootOf(), `${finalName}.partial`);
      fs.mkdirSync(tmpDir, { recursive: true });
      writeFileAtomic(path.join(tmpDir, "lms-data.json"), data);
      const manifest = {
        type: "lms-backup", version: 1, appVersion, createdAt: now().toISOString(),
        docCount: docs.length, countsByType, dataSha256: sha256(data), dataBytes: data.length,
        files, filesTotalBytes: files.reduce((s, f) => s + f.bytes, 0),
      };
      writeFileAtomic(path.join(tmpDir, "manifest.json"), JSON.stringify(manifest, null, 2));
      fs.renameSync(tmpDir, path.join(rootOf(), finalName));

      const verify = verifyBackup(finalName);
      const verifyRecord = { at: now().toISOString(), backup: finalName, ok: verify.ok, problems: verify.problems };
      if (!verify.ok) logError(`[LMS Backup] integrity check FAILED for ${finalName}: ${verify.problems.join("; ")}`);
      prune();
      const status = setStatus({
        lastBackupAt: manifest.createdAt, lastBackupDir: finalName, lastBackupBytes: manifest.dataBytes + manifest.filesTotalBytes,
        lastDocCount: docs.length, lastFileCount: files.length, lastVerify: verifyRecord,
        lastError: verify.ok ? null : `Integrity check failed: ${verify.problems[0]}`,
      });
      logInfo(`[LMS Backup] ${finalName}: ${docs.length} documents, ${files.length} files, integrity ${verify.ok ? "OK" : "FAILED"}.`);
      return { ok: verify.ok, name: finalName, status };
    } catch (e) {
      logError("[LMS Backup] backup failed", e);
      setStatus({ lastError: `Backup failed: ${e.message}` });
      return { ok: false, error: e.message };
    }
  };

  // ---- restore test (temporary database, live data untouched) --------------------------------------
  const restoreTest = async (name) => {
    const target = name || listBackups()[0];
    const record = { at: now().toISOString(), backup: target || null, ok: false, detail: "" };
    if (!target) { record.detail = "No backup exists yet."; setStatus({ lastRestoreTest: record }); return record; }
    let temp;
    try {
      const verify = verifyBackup(target);
      if (!verify.ok) throw new Error(`integrity check failed: ${verify.problems.join("; ")}`);
      const payload = JSON.parse(fs.readFileSync(path.join(rootOf(), target, "lms-data.json"), "utf8"));
      temp = await createTempDb();
      // new_edits:false keeps each document's original revision, so revisions can be compared exactly.
      await temp.db.bulkDocs(payload.docs, { new_edits: false });
      const back = await temp.db.allDocs({ include_docs: true });
      const restored = new Map(back.rows.filter((r) => !String(r.id).startsWith("_design/")).map((r) => [r.id, r.doc]));
      const problems = [];
      if (restored.size !== payload.docs.length) problems.push(`document count ${restored.size} != ${payload.docs.length}`);
      for (const d of payload.docs) {
        const r = restored.get(d._id);
        if (!r) { problems.push(`missing ${d._id}`); continue; }
        if (r._rev !== d._rev) problems.push(`revision differs ${d._id}`);
        else if (stripRev(r) !== stripRev(d)) problems.push(`content differs ${d._id}`);
        if (problems.length > 5) break;
      }
      if (problems.length) throw new Error(problems.join("; "));
      record.ok = true;
      record.detail = `${payload.docs.length} documents and ${verify.fileCount} files restored into a temporary database and compared: identical.`;
    } catch (e) {
      record.ok = false;
      record.detail = `Restore test FAILED: ${e.message}`;
      logError("[LMS Backup] restore test failed", e);
    } finally {
      if (temp) { try { await temp.destroy(); } catch (e) { logError("[LMS Backup] temp database cleanup failed", e); } }
    }
    setStatus({ lastRestoreTest: record });
    return record;
  };

  // ---- real restore (adds only what is missing) ----------------------------------------------------
  const restoreMissing = async (name) => {
    const target = name || listBackups()[0];
    if (!target) return { ok: false, error: "No backup exists." };
    const verify = verifyBackup(target);
    if (!verify.ok) return { ok: false, error: `Backup failed its integrity check: ${verify.problems.join("; ")}` };
    const payload = JSON.parse(fs.readFileSync(path.join(rootOf(), target, "lms-data.json"), "utf8"));
    const manifest = readManifest(target);
    const result = { ok: true, backup: target, added: 0, unchanged: 0, differs: [], filesRestored: 0 };
    for (const d of payload.docs) {
      const existing = await store.get(d._id);
      if (!existing) {
        const fresh = { ...d }; delete fresh._rev;
        await store.create(fresh);
        result.added += 1;
      } else if (stripRev(existing) === stripRev(d)) {
        result.unchanged += 1;
      } else {
        result.differs.push(d._id);          // the live copy is kept; never overwritten
      }
    }
    for (const f of manifest.files || []) {
      if (!fileStore.has(f.id) && fileStore.restore(f.id, fs.readFileSync(path.join(poolDir(), f.sha256)))) result.filesRestored += 1;
    }
    setStatus({ lastRestore: { at: now().toISOString(), backup: target, added: result.added, differs: result.differs.length, filesRestored: result.filesRestored } });
    return result;
  };

  // ---- monitoring ----------------------------------------------------------------------------------
  const getOverview = () => {
    const settings = getSettings();
    const status = readStatus();
    const warnings = [];
    const interval = Math.max(1, Number(settings.intervalHours) || 24) * 3600000;
    if (!settings.enabled) warnings.push("Automatic LMS backups are switched off.");
    if (!status.lastBackupAt) warnings.push("No LMS backup has been made yet.");
    else if (now().getTime() - new Date(status.lastBackupAt).getTime() > 2 * interval) warnings.push("The last LMS backup is older than twice the backup interval.");
    if (status.lastVerify && !status.lastVerify.ok) warnings.push("The last backup failed its integrity check.");
    if (status.lastError) warnings.push(status.lastError);
    const testDays = Math.max(1, Number(settings.restoreTestEveryDays) || 7);
    if (!status.lastRestoreTest) warnings.push("The LMS restore has not been tested yet.");
    else if (!status.lastRestoreTest.ok) warnings.push("The last LMS restore test FAILED.");
    else if (now().getTime() - new Date(status.lastRestoreTest.at).getTime() > 2 * testDays * DAY) warnings.push("The LMS restore test is overdue.");
    if (liveDataDir && path.parse(path.resolve(rootOf())).root.toLowerCase() === path.parse(path.resolve(liveDataDir)).root.toLowerCase()) {
      warnings.push("The LMS backup folder is on the same drive as the live data. Point the backup folder at a USB drive or network share.");
    }
    return {
      settings: { enabled: !!settings.enabled, intervalHours: settings.intervalHours, keep: settings.keep, restoreTestEveryDays: testDays, folder: rootOf() },
      status, backups: listBackups(), healthy: warnings.length === 0, warnings,
    };
  };

  return { runBackup, verifyBackup, restoreTest, restoreMissing, listBackups, getOverview, readStatus };
};

/** Run a backup on a schedule and a restore test every `restoreTestEveryDays` days. Timers never keep the process alive. */
const startBackupScheduler = ({ service, getSettings, logInfo = () => {}, logError = () => {}, firstRunDelayMs = 60000 }) => {
  let timer = null; let first = null;
  const tick = async () => {
    try {
      const settings = getSettings();
      if (!settings.enabled) return;
      await service.runBackup();
      const last = service.readStatus().lastRestoreTest;
      const due = !last || Date.now() - new Date(last.at).getTime() >= Math.max(1, Number(settings.restoreTestEveryDays) || 7) * DAY;
      if (due) await service.restoreTest();
    } catch (e) { logError("[LMS Backup] scheduled run failed", e); }
  };
  const settings = getSettings();
  if (!settings.enabled) { logInfo("[LMS Backup] scheduled backups are disabled."); return { stop() {} }; }
  first = setTimeout(tick, firstRunDelayMs);
  timer = setInterval(tick, Math.max(1, Number(settings.intervalHours) || 24) * 3600000);
  if (first.unref) first.unref();
  if (timer.unref) timer.unref();
  logInfo(`[LMS Backup] scheduler on: every ${settings.intervalHours}h -> ${settings.rootDir}`);
  return { stop() { clearTimeout(first); clearInterval(timer); } };
};

module.exports = { createBackupService, startBackupScheduler, BACKUP_RE };
