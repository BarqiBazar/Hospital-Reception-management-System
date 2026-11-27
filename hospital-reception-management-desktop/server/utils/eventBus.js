/**
 * Tiny Server-Sent Events (SSE) hub for LAN-wide live refresh. When a desk writes data, the relevant
 * controller calls `broadcast(topic)`; every connected desk receives the topic name and refetches just
 * that resource — no polling, no full-page reloads. One-way (server → desks), plain HTTP, and the
 * browser's EventSource reconnects on its own.
 *
 * Only topic NAMES are sent (e.g. "transactions") — never row data — so the stream carries nothing
 * sensitive and can sit ahead of auth (a locked-out/again-logging-in desk still gets nudges).
 */
const clients = new Set();

// Register an SSE response stream + start a keep-alive heartbeat. Removed automatically on disconnect.
function handler(req, res) {
  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-cache, no-transform",
    Connection: "keep-alive",
    "X-Accel-Buffering": "no", // disable proxy buffering so events flush immediately
  });
  res.write(": connected\n\n");
  clients.add(res);

  const heartbeat = setInterval(() => {
    try { res.write(": ping\n\n"); } catch (e) { clearInterval(heartbeat); }
  }, 25000);

  const cleanup = () => { clearInterval(heartbeat); clients.delete(res); };
  req.on("close", cleanup);
  res.on("close", cleanup);
  res.on("error", cleanup);
}

// Notify every connected desk that `topic` changed. `payload` is optional and kept small.
function broadcast(topic, payload) {
  if (!topic) return;
  const line = `data: ${JSON.stringify({ topic, ts: Date.now(), ...(payload ? { payload } : {}) })}\n\n`;
  for (const res of clients) {
    try { res.write(line); } catch (e) { clients.delete(res); }
  }
}

// End every stream (server shutting down). The desks' EventSource reconnects by itself when the server is back.
function closeAll() {
  for (const res of clients) {
    try { res.end(); } catch (e) { /* already gone */ }
  }
  clients.clear();
}

module.exports = { handler, broadcast, closeAll, clientCount: () => clients.size };
