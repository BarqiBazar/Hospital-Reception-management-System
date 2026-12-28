/**
 * The two Linux ways of installing, where electron-updater's own steps are not safe enough.
 */
const fs = require("fs");
const path = require("path");
const { spawnSync } = require("child_process");

const canWrite = (dir) => { try { fs.accessSync(dir, fs.constants.W_OK); return true; } catch (e) { return false; } };

/**
 * AppImage: put the new file in the old one's place. The library deletes the running file first and then moves the new
 * one in, so a failure in between leaves no program at all. Here the new file is complete beside the old one before a
 * single rename swaps them, and the old version is kept as `<name>.previous`.
 */
const replaceAppImage = ({ downloaded, target }) => {
  const staged = `${target}.new`;
  fs.copyFileSync(downloaded, staged);
  fs.chmodSync(staged, 0o755);
  fs.rmSync(`${target}.previous`, { force: true });
  try { fs.linkSync(target, `${target}.previous`); }                 // instant; falls back to a copy (USB sticks, FAT)
  catch (e) { fs.copyFileSync(target, `${target}.previous`); }
  fs.renameSync(staged, target);
  return target;
};

const appImageProblem = (target) => {
  if (!target || !fs.existsSync(target)) return "The program file could not be found.";
  if (!canWrite(path.dirname(target)) || !canWrite(target)) {
    return `The program cannot replace itself in ${path.dirname(target)}. Move it to a folder you can write to, such as your home folder.`;
  }
  return "";
};

const run = (command, args) => spawnSync(command, args, { encoding: "utf8", env: { ...process.env, LC_ALL: "C" }, timeout: 120000 });

/**
 * .deb: the library installs with `dpkg -i ... || apt-get install -f -y`. If a library the new version needs is
 * missing (a hospital PC with no internet), that second command can REMOVE the program. So ask apt first, without
 * changing anything, whether this package would install on its own.
 * @returns "" when it is safe, otherwise the reason in plain words.
 */
const debProblem = ({ file, packageName, exec = run }) => {
  const result = exec("apt-get", ["--simulate", "--no-download", "-o", "Debug::NoLocking=1", "install", file]);
  if (result.error) return `The package could not be checked (${result.error.message}).`;
  const lines = String(result.stdout || "").split("\n");
  const removed = lines.filter((l) => l.startsWith("Remv ")).map((l) => l.split(" ")[1]);
  const extra = lines.filter((l) => l.startsWith("Inst ")).map((l) => l.split(" ")[1]).filter((n) => n !== packageName);
  if (result.status !== 0 || removed.length || extra.length) {
    const names = [...new Set([...extra, ...removed])].join(", ");
    return `This computer is missing something the new version needs${names ? ` (${names})` : ""}. Install the update by hand with internet access.`;
  }
  return "";
};

module.exports = { replaceAppImage, appImageProblem, debProblem, canWrite };
