# LMS pre-merge report (branch `feature/lms-module`)

Reviewer: Claude (automated review plus test runs). Nothing was merged or pushed. No real patient data was opened or used: every test uses fixtures and a throw-away application-data folder that is deleted after the run.

## Verdict
**Ready to merge after the manual steps in section 7**, with the open risks in section 6 accepted or scheduled. No blocking defect was found. Two documentation errors and one weak mutation test were found and fixed during this review.

## 1. Mutation test (item 1)
The earlier "caught 3 of 4" Phase 5 result had one escape: removing `!d.outdated` from reception's `canDownload`. That change cannot alter behaviour, because `describe()` already forces the stage of an outdated report to `awaiting_approval`; the check is defence in depth. The real property is "after a correction, reception cannot open the old published report", so it was tested at its source with a genuinely published report that is then corrected:

| Mutation | Result |
|---|---|
| A: a corrected result no longer marks the published report outdated | caught, 3 tests fail |
| B: approval no longer bound to the result version the technician saw | caught, 4 tests fail |

Mutation totals for the branch: Phase 5, 5 of 5 effective mutations caught; Phase 6, 5 of 5 caught. Source files were restored after every mutation (byte-compared).

## 2. Test runs on the final code (item 2)
| Suite | Result |
|---|---|
| Server, Node 24.13.1 (38 files, includes all pre-existing HMS tests) | 467 / 467 |
| Server, Electron's Node 20.18.1 | 467 / 467 |
| Interface unit tests | 86 / 86 |
| Interface render smoke (real JSX and PrimeReact, server-side rendering) | 70 / 70 |
| Real-server end-to-end (real HMS server on Electron, all roles, billing to confirmed report, PDFs, corrections, dashboards, audit, backup) | 133 / 133 |
| Disaster restore (records deleted, restart, restore; PDFs byte-identical, second restore changes nothing) | 8 / 8 |
| Interface production build | OK |

Not run: the client app's own build and render smoke (its `node_modules` is not installed on this PC). The client UI files are byte-identical to the desktop UI files (checked for every LMS file and the shared files), and `npm run sync:client` produced them.

## 3. Branch and commits (item 3)
Base: `main` = `origin/main` = `3650556`. The branch has **five** commits, because Phase 1 was design and architecture documents only and produced no commit:

| Phase | Commit |
|---|---|
| 2 HMS integration | `7f720cd` |
| 3 configuration and samples | `f0dca4e` |
| 4 result entry | `0070b8b` |
| 5 approval record, PDF, delivery | `d98d4e3` |
| 6 dashboards, hardening, operations | `6da198d` |

Diff against `main`: 161 files, +15,035 / -12. Existing HMS files changed (20, all reviewed, all intentional):
- `controllers/staff.controller.js`: only the Super Admin can grant laboratory role or permissions.
- `controllers/transaction.controller.js`: three calls that create, cancel or flag the LMS order. They never throw and never block billing.
- `controllers/system.controller.js`, `utils/backup.js`, `scripts/reset-to-base.js`: HMS backup, restore, cloud push and reset now skip `lms:` documents; readiness list gains a laboratory backup check.
- `db/config.js`: **`labtests` is no longer synchronised** (one line commented out; every other database syncs as before).
- `index.js`, `utils/setupDesignDocs.js`: mount `/lms`, start and stop LMS jobs, add the additive `_design/lms` document.
- `utils/feeEngine.js`: a billed test now also carries its catalogue `id` when it has one (additive; old shape otherwise).
- UI (desktop and client copies): Navbar, route permissions, routes, StaffForm, SystemAdmin and one test file.
No HMS authentication, billing arithmetic, or other database code was altered.

## 4. Lock files (item 4)
`package-lock.json` (root, `interface/`, `server/`) are modified in the working tree, **not staged, and in none of the five commits** (0 lock files in the branch diff). They were modified before this work began. Note for whoever commits them: the committed root lock lists `pdfkit`, which no `package.json` declares, and the working-tree version removes it, so the modification is lock drift. LMS added no dependency (a static test enforces it).

## 5. Security, completeness, accidental changes (item 5)
Checked and clean:
- Every LMS route is behind `requirePermission` (deny by default); the end-to-end run exercises each route against 11 account types, including other-hospital and unauthenticated callers.
- Hospital scoping on every query (tested, including the dashboard).
- Errors never leak internals (500 returns a fixed message; stack goes to the local log only).
- Report PDFs: private folder, random ids, hash verified on every read, a tampered or missing file is never served, `no-store`, inline, safe file names.
- Audit and event records are append-only; refused access attempts are audited (route only, no body or query).
- No prices or result values on the dashboard, reports list for reception, or audit entries (tested).
- No `eval`, `Function`, child processes, `innerHTML`, or `Math.random` in LMS code; no new runtime dependency; no secrets, keys or real data in the diff (the only credential-like strings are test fixtures).
- No TODO/FIXME or stub left in LMS code.
- LMS never writes the shared `audit` database; `labtests` documents use the `lms:` prefix only; legacy `labtests` documents are never read or changed.

## 6. Remaining risks
1. **Non-Latin text in PDFs (Latin-1 limit).** The built-in PDF writer supports Latin-1 only; any other character (for example an Urdu patient name) prints as `?`. Generation succeeds and the technician sees a 9-second warning toast; nothing stops publication, and the warning is not shown again. A report whose patient name prints as `?????` is an identification risk. The count of unsupported characters is stored on each report version but not surfaced. I could not confirm whether HMS accepts non-Latin patient names (no validator was found); check on the real installation. Mitigations, in order of effort: (a) require Latin names in registration; (b) block or confirm publication when the stored unsupported count is above zero; (c) embed a Unicode font in the PDF writer (a new runtime dependency or font file, needs approval).
2. **Plain HTTP on the LAN.** HMS serves HTTP; the bearer token and patient data cross the LAN in clear text. This is inherited from HMS, not introduced by LMS, but laboratory reports raise the sensitivity. Mitigate with an isolated or switched network, a TLS reverse proxy on the Server PC, or HMS TLS support in a later change.
3. **Laboratory data exists in one place** (the Server PC `labtests` database and `lms-files` folder). It is not replicated. Its only protection is the LMS backup. By default the LMS backup goes to `%APPDATA%\hospital-reception-management-system\server\backups\lms`, the same drive as the live data, so until the backup folder is moved to external media a disk failure loses both.
4. **Existing installations: `labtests` replication stops.** If an installation already synchronised `labtests` to CouchDB, that sync no longer runs. The retired catalogue is not used, but any cloud copy will go stale.
5. **Real `labtests` data was never profiled.** Run `tools/profile-labtests.js` (in the separate LMS planning folder) on a copy of a real backup before go-live, to confirm no legacy document uses an `lms:` id.
6. **Untested in this review:** real barcode scanner and label printer, a technician working from a client PC over a real LAN, very large datasets (dashboard reads up to 20,000 audit rows per request and the report queues show the first 500), and the client app build.
7. **Report and plan documents outside the repository.** The Phase 3 to 6 implementation reports and the master prompt live in a separate folder (`laboratory-Management-System`), not in this repository. This review did not touch that folder further.
8. **Manual pathologist approval** is a record made by the technician, by design. The system cannot prove that approval happened; the report footer says it is not a signature or a diagnosis.

## 7. Required manual deployment steps
1. **Configure the external backup (required before go-live).** In **System Config -> Backup**, set the backup folder to a USB drive or network share. LMS backups then go to its `lms` subfolder. Verify the "same drive as live data" warning disappears from the Dashboard, Lab Backup page and System readiness list.
2. Open **Laboratory -> Lab Backup**; press **Back up now**, then **Test restore**; confirm Healthy. Repeat after the first real reports are produced.
3. Keep a second copy of the backup medium off-site or in a second location; test **Restore missing data** on a spare PC once.
4. Back up the Server PC before installing the new build (HMS backup plus a copy of `%APPDATA%\hospital-reception-management-system\server`).
5. Install the build on the Server PC first, then the client PCs (`npm run sync:client` then build the client). On first start the additive `_design/lms` is created.
6. As Super Admin: enter laboratory configuration (categories, sample types, reasons, templates, tests), the report header and footer, and the label size. All medical content starts empty; nothing is invented.
7. Create the single laboratory technician (Laboratory Technician, laborders View, Create, Edit). Give reception accounts `labreports` View, and Edit only for those who confirm receipt. Confirm the Medical Superintendent and Accountant have no laboratory access.
8. Decide the Latin-1 policy (risk 1) before the first Urdu-named patient is billed.
9. Run `tools/profile-labtests.js` on a copy of the real backup (risk 5).
10. Windows hardening on the Server PC: separate Windows accounts, BitLocker, restricted LAN access (risks 2 and 3).
11. Decide how to treat the three modified `package-lock.json` files (risk in section 4) before or after the merge.
12. Merge by pull request after your review; do not force-push.

## 8. Documentation corrected in this review
- `LMS-Operations.md` said the backup folder is chosen on the Lab Backup page. That page only displays it; the folder is set in System Config -> Backup (the LMS folder is `lms` inside it, with an optional `dir` override in `lms-backup-config.json`). Fixed in three places.
- The backup, recovery and upgrade steps were otherwise checked against the code (default schedule 24 h, keep 14, restore test every 7 days, restore adds only missing records, never overwrites) and match.
