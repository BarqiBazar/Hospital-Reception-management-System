/** Test support: a throwaway signing key, a release on a local "website", and temporary folders. */
const crypto = require("crypto");
const fs = require("fs");
const http = require("http");
const os = require("os");
const path = require("path");

const SHARED = path.resolve(__dirname, "..", "..", "..", "..", "shared", "updater");
const shared = (name) => require(path.join(SHARED, name));

const makeKey = (id = "test-1") => {
  const { publicKey, privateKey } = crypto.generateKeyPairSync("ed25519", {
    publicKeyEncoding: { type: "spki", format: "pem" },
    privateKeyEncoding: { type: "pkcs8", format: "pem" },
  });
  return { id, publicKey, privateKey };
};

const tempDir = () => fs.mkdtempSync(path.join(os.tmpdir(), "hrms-update-"));
const sha512 = (data) => crypto.createHash("sha512").update(data).digest("base64");

const TARGETS = [
  ["server", "nsis", "HRMS-Server-Setup-V.exe"], ["client", "nsis", "HRMS-Client-Setup-V.exe"], ["lab", "nsis", "HRMS-Laboratory-Setup-V.exe"],
  ["server", "deb", "HRMS-Server-V.deb"], ["client", "deb", "HRMS-Client-V.deb"], ["client", "appimage", "HRMS-Client.AppImage"],
];

/** A published version: the file contents and its signed release.json. */
const makeRelease = (version, key, change = (p) => p) => {
  const files = {};
  const list = TARGETS.map(([app, kind, pattern]) => {
    const name = pattern.replace("V", version);
    files[name] = Buffer.from(`${app} ${kind} ${version} `.repeat(500));
    return { app, kind, name, size: files[name].length, sha512: sha512(files[name]) };
  });
  const payload = change({ product: "hrms", version, published: "2026-11-27T00:00:00.000Z", files: list });
  const text = shared("release").signRelease(payload, { privateKey: key.privateKey, keyId: key.id });
  return { version, payload, files, text };
};

const listen = (handler) => new Promise((resolve) => {
  const server = http.createServer(handler);
  server.listen(0, "127.0.0.1", () => resolve({
    url: `http://127.0.0.1:${server.address().port}`,
    close: () => new Promise((done) => { server.closeAllConnections(); server.close(done); }),
  }));
});

/** A static website holding releases, with Range support like a real web server. `site.latest` can be changed. */
const website = async (releases) => {
  const site = { latest: releases[releases.length - 1], requests: [] };
  const server = await listen((req, res) => {
    site.requests.push({ url: req.url, range: req.headers.range || "" });
    const parts = req.url.split("?")[0].split("/").filter(Boolean);
    let body = null;
    if (parts.length === 1 && parts[0] === "release.json") body = Buffer.from(site.latest.text);
    const release = releases.find((r) => r.version === parts[0]);
    if (parts.length === 2 && release) body = parts[1] === "release.json" ? Buffer.from(release.text) : release.files[parts[1]];
    if (!body) { res.writeHead(404); return res.end(); }
    const range = /^bytes=(\d+)-$/.exec(req.headers.range || "");
    if (range) {
      const from = Number(range[1]);
      res.writeHead(206, { "Content-Length": body.length - from, "Content-Range": `bytes ${from}-${body.length - 1}/${body.length}` });
      return res.end(body.subarray(from));
    }
    res.writeHead(200, { "Content-Length": body.length });
    return res.end(body);
  });
  return Object.assign(site, server);
};

module.exports = { shared, SHARED, makeKey, makeRelease, tempDir, sha512, listen, website };
