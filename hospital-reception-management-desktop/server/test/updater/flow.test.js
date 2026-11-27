const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const http = require("http");
const express = require("express");
const { shared, makeKey, makeRelease, tempDir, listen, website } = require("./helpers");
const { createStore } = shared("store");
const { verifyRelease } = shared("release");
const { createUpdatesRouter } = require("../../routes/updates.routes");

/** Website -> server PC -> desks, with the server always updated first and desks only when the administrator allows. */

const key = makeKey();
const v11 = makeRelease("1.1.0", key);
const v12 = makeRelease("1.2.0", key);

const setUp = async (releases = [v11, v12]) => {
  const site = await website(releases);
  const dir = tempDir();
  return { site, dir, store: createStore({ dir, keys: [key], website: site.url }) };
};

test("check offers a newer version with this server's file and its desks' files only", async () => {
  const { site, store } = await setUp();
  store.noteDesk("client", "nsis");
  const offer = await store.check({ current: "1.1.0", serverKind: "nsis" });
  assert.equal(offer.version, "1.2.0");
  assert.deepEqual(offer.files.map((f) => `${f.app}/${f.kind}`).sort(), ["client/nsis", "server/nsis"]);
  await site.close();
});

test("with no desk seen yet, it fetches desks like the server; chosen kinds are added", async () => {
  const { site, store } = await setUp();
  const plain = await store.check({ current: "1.1.0", serverKind: "nsis" });
  assert.deepEqual(plain.files.map((f) => `${f.app}/${f.kind}`).sort(), ["client/nsis", "lab/nsis", "server/nsis"]);
  const mixed = await store.check({ current: "1.1.0", serverKind: "nsis", deskKinds: ["deb"] });
  assert.deepEqual(mixed.files.map((f) => `${f.app}/${f.kind}`).sort(), ["client/deb", "server/nsis"]);
  await site.close();
});

test("an older version on the website is never offered", async () => {
  const { site, store } = await setUp();
  site.latest = v11;
  assert.deepEqual(await store.check({ current: "1.2.0", serverKind: "nsis" }), { available: false, version: "1.1.0" });
  await site.close();
});

test("a website without a trusted release is refused", async () => {
  const { site, store } = await setUp([makeRelease("1.2.0", makeKey(key.id))]);
  await assert.rejects(store.check({ current: "1.1.0", serverKind: "nsis" }), /cannot be trusted/);
  await site.close();
});

test("a download is complete before it counts, and desks wait for the administrator and the server", async () => {
  const { site, dir, store } = await setUp();
  const offer = await store.check({ current: "1.1.0", serverKind: "nsis" });
  const seen = [];
  await store.download(offer, { onProgress: (p) => seen.push(p) });
  assert.equal(seen.at(-1).done, offer.bytes);
  assert.equal(store.state().downloaded, "1.2.0");
  assert.ok(fs.existsSync(path.join(dir, "1.2.0", "release.json")));

  // The server still runs 1.1.0: its own updater sees 1.2.0, desks see nothing, and cannot be allowed yet.
  assert.equal(store.offerTo({ local: true, app: "server", current: "1.1.0" }).release.version, "1.2.0");
  assert.equal(store.offerTo({ local: false, app: "client", current: "1.1.0" }), null);
  assert.throws(() => store.allowDesks({ current: "1.1.0" }), /not downloaded/);

  // The server now runs 1.2.0.
  assert.equal(store.offerTo({ local: false, app: "client", current: "1.2.0" }), null);
  store.allowDesks({ current: "1.2.0" });
  assert.equal(store.offerTo({ local: false, app: "client", current: "1.2.0" }).release.version, "1.2.0");
  assert.ok(store.fileFor({ local: false, name: "HRMS-Client-Setup-1.2.0.exe", current: "1.2.0" }));
  assert.equal(store.fileFor({ local: false, name: "HRMS-Server-Setup-1.2.0.exe", current: "1.2.0" }), "", "desks never get the server installer");
  assert.equal(store.fileFor({ local: false, name: "state.json", current: "1.2.0" }), "");
  assert.equal(store.fileFor({ local: false, name: "..\\state.json", current: "1.2.0" }), "");

  store.stopDesks();
  assert.equal(store.offerTo({ local: false, app: "client", current: "1.2.0" }), null);
  await site.close();
});

test("a server updated by hand can fetch the desk files of its own version", async () => {
  const { site, store } = await setUp();
  const offer = await store.check({ current: "1.2.0", serverKind: "nsis" });
  assert.equal(offer.available, true);
  assert.equal(offer.newer, false);
  assert.ok(offer.files.every((f) => f.app !== "server"));
  await store.download(offer);
  store.allowDesks({ current: "1.2.0" });
  assert.equal((await store.check({ current: "1.2.0", serverKind: "nsis" })).available, false);
  await site.close();
});

test("old downloads are removed, the running and waiting versions stay", async () => {
  const { site, dir, store } = await setUp();
  await store.download(await store.check({ current: "1.1.0", serverKind: "nsis" }));
  fs.mkdirSync(path.join(dir, "1.0.0"));
  store.tidy({ current: "1.1.0" });
  assert.equal(fs.existsSync(path.join(dir, "1.0.0")), false);
  assert.ok(fs.existsSync(path.join(dir, "1.2.0")));
  await site.close();
});

// ---- over HTTP -------------------------------------------------------------------------------------------------------
const get = (url, remote) => new Promise((resolve, reject) => {
  http.get(url, { headers: remote ? { "x-test-remote": remote } : {}, agent: false }, (res) => {
    const chunks = [];
    res.on("data", (c) => chunks.push(c));
    res.on("end", () => resolve({ status: res.statusCode, body: Buffer.concat(chunks) }));
  }).on("error", reject);
});

const serverFor = (getStore, current) => {
  const app = express();
  // Stand in for a desk elsewhere on the network (a real forwarding header is ignored by the routes).
  app.use((req, res, next) => {
    if (req.headers["x-test-remote"]) Object.defineProperty(req.socket, "remoteAddress", { value: req.headers["x-test-remote"], configurable: true });
    next();
  });
  app.use(createUpdatesRouter(getStore, { current }));
  return listen(app);
};

test("routes: nothing without a store", async () => {
  const server = await serverFor(() => null, "1.2.0");
  assert.equal((await get(`${server.url}/updates/release.json?app=client&kind=nsis`)).status, 404);
  assert.equal((await get(`${server.url}/updates/HRMS-Client-Setup-1.2.0.exe`)).status, 404);
  await server.close();
});

test("routes: a desk gets the signed release and its installer only when allowed", async () => {
  const { site, store } = await setUp();
  await store.download(await store.check({ current: "1.1.0", serverKind: "nsis" }));
  const server = await serverFor(() => store, "1.2.0");
  const ask = `${server.url}/updates/release.json?app=client&kind=deb`;
  const desk = "192.168.1.20";

  assert.equal((await get(ask, desk)).status, 404);
  assert.ok(store.state().seen.includes("client/deb"), "the desk's install kind is remembered for the next download");
  store.allowDesks({ current: "1.2.0" });

  const answer = await get(ask, desk);
  assert.equal(answer.status, 200);
  assert.equal(verifyRelease(answer.body, [key]).version, "1.2.0");
  const file = await get(`${server.url}/updates/HRMS-Client-Setup-1.2.0.exe`, desk);
  assert.ok(file.body.equals(v12.files["HRMS-Client-Setup-1.2.0.exe"]));
  assert.equal((await get(`${server.url}/updates/HRMS-Server-Setup-1.2.0.exe`, desk)).status, 404);
  assert.equal((await get(`${server.url}/updates/HRMS-Server-Setup-1.2.0.exe`)).status, 200, "this computer may");
  assert.equal((await get(`${server.url}/updates/..%2Fstate.json`, desk)).status, 404);
  await server.close();
  await site.close();
});
