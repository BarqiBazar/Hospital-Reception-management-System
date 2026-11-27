/**
 * Update files for this hospital's computers, served by the server PC over the local network. No sign-in: a desk updates
 * before anyone signs in, and the files are the signed installers published by the vendor (every app checks the signature
 * itself). Only files listed in a release are served, and desks get one only when the administrator has allowed it.
 *
 * The release store is handed in by the server app (main.js); a server run without it answers 404.
 * Never mounted on the public report port.
 */
const express = require("express");
const { SERVER_VERSION } = require("../utils/appVersion");

// The socket's own address, never a forwarding header.
const isLocal = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress);

const createUpdatesRouter = (getStore, { current = SERVER_VERSION } = {}) => {
  const router = express.Router();
  const none = (res) => res.status(404).json({ message: "No update is available." });

  router.get("/updates/release.json", (req, res) => {
    const store = getStore();
    if (!store) return none(res);
    const local = isLocal(req);
    const app = String(req.query.app || "");
    if (!local) store.noteDesk(app, String(req.query.kind || ""));
    const found = store.offerTo({ local, app, current });
    if (!found) return none(res);
    res.setHeader("Cache-Control", "no-store");
    return res.type("application/json").send(found.text);
  });

  router.get("/updates/:name", (req, res) => {
    const store = getStore();
    const file = store ? store.fileFor({ local: isLocal(req), name: req.params.name, current }) : "";
    if (!file) return none(res);
    return res.sendFile(file, { dotfiles: "allow" }, (err) => { if (err && !res.headersSent) none(res); });
  });

  return router;
};

module.exports = { createUpdatesRouter };
