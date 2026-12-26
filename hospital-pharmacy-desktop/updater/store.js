/**
 * The server PC's copy of the releases, in its data folder:
 *
 *   updates/state.json               { downloaded: "1.2.0", allowed: "1.2.0", seen: ["client/nsis"] }
 *   updates/1.2.0/release.json       written LAST, so its presence means every wanted file is there and correct
 *   updates/1.2.0/<installers>
 *
 * Only the server PC reaches the website. It downloads for itself and for its desks, and the desks fetch from it over
 * the hospital network (server/routes/updates.routes.js). Desks are given only the version the server itself is running,
 * and only after the administrator allows it, so the server is always updated first.
 */
const fs = require("fs");
const path = require("path");
const { verifyRelease, selectFile, compareVersions, MAX_ENVELOPE, APPS, KINDS } = require("./release");
const { downloadFile, matches } = require("./download");

const DESKS = ["client", "lab", "ms"];

const readText = (file) => { try { return fs.readFileSync(file, "utf8"); } catch (e) { return ""; } };

const writeAtomic = (file, text) => {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
};

const createStore = ({ dir, keys, website = "", fetch = globalThis.fetch }) => {
  const stateFile = path.join(dir, "state.json");
  const state = () => {
    try { return { downloaded: "", allowed: "", seen: [], ...JSON.parse(fs.readFileSync(stateFile, "utf8")) }; }
    catch (e) { return { downloaded: "", allowed: "", seen: [] }; }
  };
  const save = (change) => writeAtomic(stateFile, JSON.stringify({ ...state(), ...change }, null, 2));
  const folder = (version) => path.join(dir, version);

  /** The verified release stored for `version`, or null. */
  const stored = (version) => {
    if (!/^\d+\.\d+\.\d+$/.test(String(version))) return null;
    const text = readText(path.join(folder(version), "release.json"));
    if (!text) return null;
    try {
      const release = verifyRelease(text, keys);
      return release.version === version ? { release, text } : null;
    } catch (e) { return null; }
  };

  /** A desk asked for updates: remember which installer it needs, so the next download includes it. */
  const noteDesk = (app, kind) => {
    if (!DESKS.includes(app) || !KINDS.includes(kind)) return;
    const seen = state().seen;
    if (!seen.includes(`${app}/${kind}`)) save({ seen: [...seen, `${app}/${kind}`] });
  };

  const fetchRelease = async (url) => {
    const res = await fetch(url, { cache: "no-store", signal: AbortSignal.timeout(30000) });
    if (!res.ok) throw new Error(res.status === 404 ? "No release was found on the update website." : `The update website answered ${res.status}.`);
    const text = await res.text();
    if (text.length > MAX_ENVELOPE) throw new Error("The update information is too large.");
    return { release: verifyRelease(text, keys), text };
  };

  /** Which files this hospital needs: the server's own, and one per kind of desk it has. */
  const wanted = (release, { serverKind, deskKinds }) => {
    const seen = state().seen;
    const targets = new Set([`server/${serverKind}`, ...seen]);
    for (const kind of deskKinds) for (const app of DESKS) targets.add(`${app}/${kind}`);
    // No desk has asked yet and nothing was chosen: assume desks like the server.
    if (targets.size === 1) for (const app of DESKS) targets.add(`${app}/${serverKind}`);
    return release.files.filter((f) => targets.has(`${f.app}/${f.kind}`));
  };

  const complete = async (version, files) => {
    for (const f of files) if (!(await matches(path.join(folder(version), f.name), f))) return false;
    return true;
  };

  /**
   * What the website offers a server running `current`: a newer version, or the desk files of the current version
   * if they are missing (a server that was updated by hand).
   */
  const check = async ({ current, serverKind, deskKinds = [] }) => {
    if (!website) throw new Error("The update website address is not set in this copy of the app.");
    let found = await fetchRelease(`${website}/release.json`);
    const order = compareVersions(found.release.version, current);
    if (order < 0) return { available: false, version: found.release.version };
    const files = wanted(found.release, { serverKind, deskKinds })
      .filter((f) => order > 0 || f.app !== "server");
    const have = stored(found.release.version) && (await complete(found.release.version, files));
    if (order === 0 && (have || !files.length)) return { available: false, version: current };
    return {
      available: true,
      newer: order > 0,
      downloaded: !!have,
      version: found.release.version,
      bytes: files.reduce((sum, f) => sum + f.size, 0),
      files,
      text: found.text,
    };
  };

  const download = async (offer, { onProgress = () => {} } = {}) => {
    if (!offer?.available) throw new Error("There is nothing to download. Check for updates first.");
    const release = verifyRelease(offer.text, keys);
    const target = folder(release.version);
    let before = 0;
    for (const f of offer.files) {
      const listed = selectFile(release, f);
      if (!listed || listed.name !== f.name || listed.sha512 !== f.sha512) throw new Error("The update information changed. Check again.");
      await downloadFile({
        url: `${website}/${release.version}/${f.name}`,
        dest: path.join(target, f.name),
        size: f.size,
        sha512: f.sha512,
        fetch,
        onBytes: (have) => onProgress({ done: before + have, total: offer.bytes, file: f.name }),
      });
      before += f.size;
    }
    writeAtomic(path.join(target, "release.json"), offer.text);
    save({ downloaded: release.version });
    return release.version;
  };

  /** The administrator lets desks update to the version the server is running. */
  const allowDesks = ({ current }) => {
    const here = stored(current);
    const deskFiles = here?.release.files.filter((f) => f.app !== "server" && fs.existsSync(path.join(folder(current), f.name)));
    if (!deskFiles?.length) throw new Error(`The desk files for version ${current} are not downloaded yet. Check for updates and download them first.`);
    save({ allowed: current });
    return current;
  };

  const stopDesks = () => save({ allowed: "" });

  /**
   * What to answer for release.json. The server's own updater (this computer) gets the downloaded version; a desk gets
   * the running version, and only once allowed.
   */
  const offerTo = ({ local, app, current }) => {
    const { downloaded, allowed } = state();
    if (local && app === "server") return stored(downloaded);
    return allowed === current ? stored(current) : null;
  };

  /** The full path of a published file this caller may download, or "". */
  const fileFor = ({ local, name, current }) => {
    const { downloaded, allowed } = state();
    const versions = local ? [downloaded, allowed === current ? current : ""] : [allowed === current ? current : ""];
    for (const version of versions) {
      const entry = stored(version)?.release.files.find((f) => f.name === name);
      if (!entry || (!local && !APPS.slice(1).includes(entry.app))) continue;
      const file = path.join(folder(version), entry.name);
      if (fs.existsSync(file)) return file;
    }
    return "";
  };

  /** Remove releases that are neither running nor waiting to be installed. */
  const tidy = ({ current }) => {
    const keep = new Set([current, state().downloaded]);
    for (const entry of fs.existsSync(dir) ? fs.readdirSync(dir, { withFileTypes: true }) : []) {
      if (entry.isDirectory() && /^\d+\.\d+\.\d+$/.test(entry.name) && !keep.has(entry.name)) {
        fs.rmSync(folder(entry.name), { recursive: true, force: true });
      }
    }
  };

  return { state, stored, noteDesk, check, download, allowDesks, stopDesks, offerTo, fileFor, tidy };
};

module.exports = { createStore };
