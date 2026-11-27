const { test } = require("node:test");
const assert = require("node:assert");
const http = require("http");
const eventBus = require("../utils/eventBus");

/** The live-refresh streams never end by themselves, so a shutdown has to end them or the server never closes. */
test("closing the event streams lets the server close", async () => {
  const server = http.createServer(eventBus.handler);
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  let ended;
  const finished = new Promise((resolve) => { ended = resolve; });
  await new Promise((resolve) => {
    http.get({ host: "127.0.0.1", port: server.address().port, agent: false }, (res) => {
      res.once("data", resolve);
      res.on("end", ended);
    });
  });
  assert.equal(eventBus.clientCount(), 1);
  eventBus.closeAll();
  await finished;
  await new Promise((resolve) => server.close(resolve));
  assert.equal(eventBus.clientCount(), 0);
});
