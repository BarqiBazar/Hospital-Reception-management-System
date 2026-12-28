/**
 * Update screens: whether a desk may work with a server, and which update steps the server PC offers.
 */
import test from "node:test";
import assert from "node:assert/strict";
import {
  compareVersions, deskProblem, mustUpdateFirst, readServerVersion, seenKinds, sizeText, stationSteps,
} from "../src/features/updates/utils/updateHelpers.js";

const server = (version, minDeskVersion = "1.1.0") => ({ app: "hrms-server", version, minDeskVersion });

test("version numbers compare as numbers", () => {
  assert.equal(compareVersions("1.10.0", "1.9.0"), 1);
  assert.equal(compareVersions("1.2.0", "1.2.0"), 0);
  assert.equal(compareVersions("1.1.0", "1.2.0"), -1);
});

test("a desk within range works; too old or newer than the server is stopped", () => {
  assert.equal(deskProblem("1.1.0", server("1.1.0")), "");
  assert.equal(deskProblem("1.1.0", server("1.3.0")), "", "an older desk still works until updates are allowed");
  assert.match(deskProblem("1.1.0", server("1.3.0", "1.2.0")), /Update this computer/);
  assert.match(deskProblem("1.3.0", server("1.2.0")), /Update the server first/);
});

test("a server too old to say its version is stopped; an unreachable one is left to sign-in", () => {
  assert.match(deskProblem("1.1.0", { old: true }), /older version/);
  assert.equal(deskProblem("1.1.0", null), "");
  assert.equal(deskProblem("1.1.0", { message: "something else" }), "");
  assert.equal(deskProblem(undefined, server("1.1.0")), "");
});

test("reading the version: old servers answer 401, network failures give nothing", async () => {
  const answer = (status, body) => async (url) => { assert.equal(url, "http://s:8100/version"); return { status, ok: status === 200, json: async () => body }; };
  assert.deepEqual(await readServerVersion("http://s:8100/", answer(200, server("1.1.0"))), server("1.1.0"));
  assert.deepEqual(await readServerVersion("http://s:8100", answer(401)), { old: true });
  assert.equal(await readServerVersion("http://s:8100", answer(500)), null);
  assert.equal(await readServerVersion("http://s:8100", async () => { throw new Error("offline"); }), null);
});

test("a ready update comes before sign-in, but a failed install does not lock the desk", () => {
  assert.equal(mustUpdateFirst({ phase: "ready", message: "" }), true);
  assert.equal(mustUpdateFirst({ phase: "installing" }), true);
  assert.equal(mustUpdateFirst({ phase: "ready", message: "cancelled" }), false);
  assert.equal(mustUpdateFirst({ phase: "downloading" }), false);
  assert.equal(mustUpdateFirst(null), false);
});

test("server PC steps follow the order check, download, install, allow", () => {
  const base = { current: "1.1.0", problem: "", working: "", offer: null, downloaded: "", allowed: "", deskFilesReady: false, install: { reason: "" } };
  const none = { check: true, download: false, install: false, allow: false, stop: false };
  assert.deepEqual(stationSteps(base), none);
  assert.equal(stationSteps({ ...base, offer: { available: true, downloaded: false } }).download, true);
  assert.equal(stationSteps({ ...base, downloaded: "1.2.0" }).install, true);
  assert.equal(stationSteps({ ...base, downloaded: "1.1.0" }).install, false, "nothing newer to install");
  assert.equal(stationSteps({ ...base, downloaded: "1.2.0", install: { reason: "zip copy" } }).install, false);
  assert.equal(stationSteps({ ...base, deskFilesReady: true }).allow, true);
  assert.deepEqual([stationSteps({ ...base, deskFilesReady: true, allowed: "1.1.0" }).allow, stationSteps({ ...base, allowed: "1.1.0" }).stop], [false, true]);
  assert.deepEqual(stationSteps({ ...base, working: "download", downloaded: "1.2.0" }), { ...none, check: false });
  assert.deepEqual(stationSteps({ ...base, denied: true }), { ...none, check: false });
});

test("sizes and desk kinds", () => {
  assert.equal(sizeText(350 * 1024 * 1024), "350 MB");
  assert.equal(sizeText(1.5 * 1024 * 1024 * 1024), "1.5 GB");
  assert.deepEqual(seenKinds(["client/deb", "lab/deb", "client/nsis"]), ["deb", "nsis"]);
});
