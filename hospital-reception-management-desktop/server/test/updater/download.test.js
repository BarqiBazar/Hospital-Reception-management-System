const { test } = require("node:test");
const assert = require("node:assert");
const fs = require("fs");
const path = require("path");
const { shared, tempDir, sha512, listen } = require("./helpers");
const { downloadFile } = shared("download");

const body = Buffer.from("installer-bytes ".repeat(4000));
const wanted = (extra = {}) => ({ dest: path.join(tempDir(), "setup.exe"), size: body.length, sha512: sha512(body), ...extra });

const serve = async (handler) => {
  const seen = [];
  const server = await listen((req, res) => { seen.push(req.headers.range || ""); handler(req, res); });
  return Object.assign(server, { seen });
};

test("a complete download appears under its final name", async () => {
  const site = await serve((req, res) => res.end(body));
  const file = wanted();
  await downloadFile({ url: site.url, ...file });
  assert.ok(fs.readFileSync(file.dest).equals(body));
  assert.equal(fs.existsSync(`${file.dest}.part`), false);
  await site.close();
});

test("after a broken connection it continues where it stopped", async () => {
  let first = true;
  const site = await serve((req, res) => {
    if (first) {
      first = false;
      res.writeHead(200, { "Content-Length": body.length });
      res.write(body.subarray(0, 20000), () => setTimeout(() => res.destroy(), 50));
      return;
    }
    const from = Number(/bytes=(\d+)-/.exec(req.headers.range)[1]);
    res.writeHead(206);
    res.end(body.subarray(from));
  });
  const file = wanted();
  await assert.rejects(downloadFile({ url: site.url, ...file }));
  assert.equal(fs.existsSync(file.dest), false);
  const kept = fs.statSync(`${file.dest}.part`).size;
  assert.ok(kept > 0);
  await downloadFile({ url: site.url, ...file });
  assert.equal(site.seen[1], `bytes=${kept}-`);
  assert.ok(fs.readFileSync(file.dest).equals(body));
  await site.close();
});

test("a server that ignores the range starts the file again", async () => {
  const site = await serve((req, res) => res.end(body));
  const file = wanted();
  fs.writeFileSync(`${file.dest}.part`, body.subarray(0, 100));
  await downloadFile({ url: site.url, ...file });
  assert.ok(fs.readFileSync(file.dest).equals(body));
  await site.close();
});

test("a file that does not match the release is deleted", async () => {
  const site = await serve((req, res) => res.end(Buffer.alloc(body.length, 1)));
  const file = wanted();
  await assert.rejects(downloadFile({ url: site.url, ...file }), /does not match/);
  assert.equal(fs.existsSync(file.dest), false);
  assert.equal(fs.existsSync(`${file.dest}.part`), false);
  await site.close();
});

test("more data than published is cut off and thrown away", async () => {
  const site = await serve((req, res) => res.end(Buffer.concat([body, body])));
  const file = wanted();
  await assert.rejects(downloadFile({ url: site.url, ...file }), /larger than published/);
  assert.equal(fs.existsSync(`${file.dest}.part`), false);
  await site.close();
});

test("a connection that goes quiet gives up", async () => {
  const site = await serve((req, res) => { res.writeHead(200); res.write(body.subarray(0, 10)); });
  await assert.rejects(downloadFile({ url: site.url, ...wanted({ idleMs: 200 }) }), /connection stopped/);
  await site.close();
});

test("an already downloaded file is not fetched again", async () => {
  const file = wanted();
  fs.writeFileSync(file.dest, body);
  await downloadFile({ url: "http://127.0.0.1:1/unreachable", ...file });
});
