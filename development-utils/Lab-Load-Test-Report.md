# Laboratory load test report (10 lakh lab visits)

Date: 2026-12-02. Environment: LOCAL PouchDB (isolated folder, no sync), Windows 10, Electron 32 (Node 20) runtime.
Status: **seeding finished; screen-level verification NOT finished** (indexes still building when this was written).

## What was actually tested

| Item | Requested | Actually done |
|---|---|---|
| Lab visits (order → sample → result → report) | 10 lakh (1,000,000) | **1,000,000 seeded** |
| Patients | "80 lakh already exist" | **Not tested at 80 lakh.** This machine had 9 patients; 250,000 were added. The 80 lakh exist on another install and were not available here |
| Transactions | - | 1,000,000 lab transactions (+27 existing) |
| Report PDFs | - | One shared demo PDF per test (141 tests, 13.5 MB). Not 10 lakh individual PDFs (about 20 GB) |

So this is a **10 lakh lab / 2.5 lakh patient** test, not an 80 lakh patient test.

## Seed (script `server/scripts/seed-lab-load.js`)
- 1,000,000 visits written in **12.6 minutes (~1,330 visits/s)**, batch 2,000, deterministic ids (re-run skips finished batches).
- Documents per visit: transaction, order, 1–2 samples, result head + version, report head + version (about 8 million lab documents).
- Report stage mix: 72% published, 8% viewed, 6% confirmed, 4% generated, 3% approved, 3% result submitted, 2% sample only, 2% order only.
- Disk after seeding: labtests 3.4 GB, transactions 0.5 GB, patients 0.06 GB (+ indexes).

## Findings
1. **First query on a large database blocks the screens.** PouchDB builds each view on first use. With the apps open, patient, transaction and lab requests waited minutes with no error in the log; the Super Admin screens looked empty. The server process grew to 3.7 GB RAM.
2. **Index build times measured** (standalone, apps stopped): patients/byAdminOrStaff 157 s, patients/byUserIdAndPhoneNumber 162 s, patients/byUserIdAndId 10 s, patients/byPatientRef 10 s (250,000 patients). Transactions and labtests: pending when written.
3. **Super Admin cannot open lab worklists** (HTTP 403 `LMS_FORBIDDEN`): by design, lab screens need a lab technician or reception account. The Super Admin can use the admin report search.
4. **Accounts:** Super Admin, Medical Superintendent and Accountant demo logins work. The demo `reception` password was rejected (changed). The `Test` lab technician's password is unknown.

## Not yet verified (open items)
- Lab orders, samples, results and reports shown on screen at this size.
- Page timing for orders, samples and report lists after the indexes are built.
- Search by order number / patient ID at 10 lakh.
- Memory and stability of the server while indexing labtests.

## Recommendation
- Build indexes before first use (`server/scripts/warm-indexes.js`, apps stopped), then check the lists.
- Re-run with the full patient count on a copy of the real data to test the 80 lakh figure.
- Consider building indexes at server start in the background so the first user does not wait.
