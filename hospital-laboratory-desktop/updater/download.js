/**
 * Download one release file, resuming after a broken connection, and accept it only if its size and SHA-512 are exactly
 * what the signed release says. The final name appears only when the file is complete and correct.
 */
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");

const sha512Of = (file) => new Promise((resolve, reject) => {
  const hash = crypto.createHash("sha512");
  fs.createReadStream(file).on("data", (c) => hash.update(c)).on("error", reject).on("end", () => resolve(hash.digest("base64")));
});

const sizeOf = (file) => { try { return fs.statSync(file).size; } catch (e) { return 0; } };

const matches = async (file, { size, sha512 }) => sizeOf(file) === size && (await sha512Of(file)) === sha512;

/**
 * @param {{url: string, dest: string, size: number, sha512: string, fetch?: Function, onBytes?: (have: number) => void,
 *          idleMs?: number}} options   `fetch` is Electron's net.fetch in the app (it uses the system proxy).
 */
const downloadFile = async ({ url, dest, size, sha512, fetch = globalThis.fetch, onBytes = () => {}, idleMs = 60000 }) => {
  if (await matches(dest, { size, sha512 })) { onBytes(size); return dest; }
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  const part = `${dest}.part`;
  if (sizeOf(part) > size) fs.rmSync(part, { force: true });
  let have = sizeOf(part);

  if (have < size) {
    const abort = new AbortController();
    let idle;
    const alive = () => { clearTimeout(idle); idle = setTimeout(() => abort.abort(), idleMs); };
    let handle;
    try {
      alive();
      const res = await fetch(url, { headers: have ? { Range: `bytes=${have}-` } : {}, signal: abort.signal, cache: "no-store" });
      if (!(res.status === 200 || (have && res.status === 206))) throw new Error(`The download failed (the server answered ${res.status}).`);
      if (res.status === 200) have = 0;                       // the server ignored the range: start again
      handle = await fs.promises.open(part, have ? "a" : "w");
      for await (const chunk of res.body) {
        alive();
        have += chunk.length;
        if (have > size) { abort.abort(); throw new Error("The downloaded file is larger than published."); }
        await handle.write(chunk);
        onBytes(have);
      }
    } catch (e) {
      if (have > size) { await handle?.close(); handle = null; fs.rmSync(part, { force: true }); }
      throw abort.signal.aborted && have <= size ? new Error("The connection stopped. Try again: the download continues where it left off.") : e;
    } finally {
      clearTimeout(idle);
      await handle?.close();
    }
  }

  if (sizeOf(part) < size) throw new Error("The download is not complete. Try again: it continues where it left off.");
  if (!(await matches(part, { size, sha512 }))) {
    fs.rmSync(part, { force: true });
    throw new Error("The downloaded file does not match the published release. It was deleted.");
  }
  fs.rmSync(dest, { force: true });
  fs.renameSync(part, dest);
  onBytes(size);
  return dest;
};

module.exports = { downloadFile, sha512Of, matches };
