/**
 * WHICH PAPER, WHICH PRINTER: General and Specialist OPD print only on A5, the laboratory token only on the receipt roll,
 * and a computer with both printers sends each to its own. Runs the real print path against a fake computer.
 */
import test from "node:test";
import assert from "node:assert/strict";
import { loadFromApp } from "./support/bundle.js";

const load = () => loadFromApp(`
  export * from "@/features/feecollection/printSlip";
  export { pagePrinterName, getPagePrinter } from "@/utils/printReceipt";
`);

const ROLL = { name: "Thermal Receipt Printer", displayName: "Thermal Receipt Printer", description: "Generic / Text Only", isDefault: true };
const LASER = { name: "HP LaserJet", displayName: "HP LaserJet" };

/** A computer: what it has saved, its printers, and a record of every job sent to a printer. */
const computer = (clientSettings, { printers = [ROLL, LASER], pageResult = { success: true } } = {}) => {
  const jobs = [];
  globalThis.window = {
    electronAPI: {
      getClientSettings: async () => clientSettings,
      getPrinters: async () => printers,
      printPage: async (p) => { jobs.push({ how: "page", printer: p.deviceName, paper: p.pageSize }); return pageResult; },
      printRaw: async (p) => { jobs.push({ how: "raw", printer: p.deviceName }); return { success: true }; },
      printHTML: async (p) => { jobs.push({ how: "roll-html", printer: p.deviceName }); return { success: true }; },
    },
  };
  return jobs;
};
const visit = (code) => ({
  _id: "t1", patient_ref: "THQ-KH-AAA-0001", patient_name: "Sana", receiptNumber: "T-1-2026", tokenNumber: 1,
  createdAt: "2026-11-30T09:15:00.000Z", category: { code, name: code }, fee: { tests: [], total: 20 },
});
// Settings that ask for the OTHER paper everywhere: none of it may move the fixed desks.
const WRONG = { printPolicy: { allowDeskOverride: true, desks: { general: "thermal", specialist: "a4", laboratory: "a4", emergency: "a5" } } };
const print = async (slips, code, settings = WRONG, opts = {}) => {
  const reasons = [];
  const ok = await slips.printTransactionSlip(visit(code), settings, { ...opts, onNotPrinted: (r) => reasons.push(r) });
  return { ok, reasons };
};

test("the paper offered: one choice for OPD and laboratory, the policy for emergency", async () => {
  const slips = await load();
  computer({ slipFormat: "a4" });
  assert.deepEqual(slips.slipFormatsFor("general"), ["a5"]);
  assert.deepEqual(slips.slipFormatsFor("specialist"), ["a5"]);
  assert.deepEqual(slips.slipFormatsFor("laboratory"), ["thermal"]);
  assert.deepEqual(slips.slipFormatsFor("emergency"), ["thermal", "a5", "a4"]);
  const noOverride = { printPolicy: { desks: WRONG.printPolicy.desks } };
  for (const settings of [WRONG, noOverride, {}]) {
    assert.equal(await slips.slipFormatFor(settings, "general"), "a5");
    assert.equal(await slips.slipFormatFor(settings, "specialist"), "a5");
    assert.equal(await slips.slipFormatFor(settings, "laboratory"), "thermal");
  }
  assert.equal(await slips.slipFormatFor(WRONG, "emergency"), "a4", "this computer's own choice still counts there");
  assert.equal(await slips.slipFormatFor(noOverride, "emergency"), "a5");
});

test("two printers on one computer: OPD goes to the A5 printer, the laboratory token to the receipt printer", async () => {
  const slips = await load();
  const jobs = computer({ defaultPrinter: ROLL.name, pagePrinter: LASER.name, slipFormat: "thermal" });
  for (const code of ["general", "specialist"]) assert.deepEqual(await print(slips, code, WRONG, { format: "thermal" }), { ok: true, reasons: [] });
  assert.deepEqual(jobs.splice(0), [{ how: "page", printer: LASER.name, paper: "A5" }, { how: "page", printer: LASER.name, paper: "A5" }]);
  assert.equal((await print(slips, "laboratory", WRONG, { format: "a4" })).ok, true);
  assert.deepEqual(jobs, [{ how: "raw", printer: ROLL.name }]);
});

test("an OPD slip never reaches the receipt printer: no A5 printer, or a failed A5 print, prints nothing and says why", async () => {
  const slips = await load();
  let jobs = computer({ defaultPrinter: ROLL.name });
  let r = await print(slips, "general");
  assert.equal(r.ok, false);
  assert.deepEqual(r.reasons, [slips.NO_PAGE_PRINTER]);
  assert.deepEqual(jobs, []);

  // nothing chosen at all, and the system default is the receipt printer
  jobs = computer({});
  assert.equal((await print(slips, "specialist")).ok, false);
  assert.deepEqual(jobs, []);

  jobs = computer({ defaultPrinter: ROLL.name, pagePrinter: LASER.name }, { pageResult: { success: false, reason: "offline" } });
  r = await print(slips, "general", WRONG, { htmlEl: { innerHTML: "<div>slip</div>" } });
  assert.equal(r.ok, false);
  assert.match(r.reasons[0], /HP LaserJet.*offline/);
  assert.deepEqual(jobs, [{ how: "page", printer: LASER.name, paper: "A5" }], "no second job on the roll");
});

test("a computer with only a page printer chosen needs no second choice", async () => {
  const slips = await load();
  const jobs = computer({ defaultPrinter: LASER.name });
  assert.equal((await print(slips, "general")).ok, true);
  assert.deepEqual(jobs, [{ how: "page", printer: LASER.name, paper: "A5" }]);
});

test("emergency is unchanged: the policy decides, and a failed page print still gives a roll slip", async () => {
  const slips = await load();
  const page = { printPolicy: { desks: { emergency: "a5" } } };
  let jobs = computer({ defaultPrinter: LASER.name });
  assert.equal((await print(slips, "emergency", page)).ok, true);
  assert.deepEqual(jobs, [{ how: "page", printer: LASER.name, paper: "A5" }]);

  jobs = computer({ defaultPrinter: ROLL.name });
  assert.equal((await print(slips, "emergency", {})).ok, true);
  assert.deepEqual(jobs, [{ how: "raw", printer: ROLL.name }]);

  jobs = computer({ defaultPrinter: ROLL.name, pagePrinter: LASER.name }, { pageResult: { success: false, reason: "offline" } });
  assert.deepEqual(await print(slips, "emergency", page), { ok: true, reasons: [] });
  assert.deepEqual(jobs.map((j) => j.how), ["page", "raw"]);
});

test("the A5 / A4 printer: the saved choice, else a chosen or default printer that is not a receipt printer", async () => {
  const slips = await load();
  assert.equal(slips.pagePrinterName({ defaultPrinter: ROLL.name, pagePrinter: LASER.name }, [ROLL, LASER]), LASER.name);
  assert.equal(slips.pagePrinterName({ defaultPrinter: LASER.name }, [ROLL, LASER]), LASER.name);
  assert.equal(slips.pagePrinterName({ defaultPrinter: ROLL.name }, [ROLL, LASER]), "");
  assert.equal(slips.pagePrinterName({}, [{ ...LASER, isDefault: true }]), LASER.name);
  assert.equal(slips.pagePrinterName({}, [ROLL]), "");
  assert.equal(slips.pagePrinterName(null, null), "");
});
