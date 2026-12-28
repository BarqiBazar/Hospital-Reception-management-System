#!/usr/bin/env node
/**
 * Make the signing keys for updates. RUN ONCE, on the computer releases are built on.
 *
 *   node scripts/update-keys.js            asks for a passphrase
 *
 * Two keys are made: one to sign releases with, and a spare in case the first is ever lost or seen by someone else.
 *   private keys  -> <your home folder>/.hrms-release/   (protected by the passphrase; never in the project, never online)
 *   public keys   -> shared/updater/keys.js              (built into the apps)
 *
 * BACK UP the private key folder and remember the passphrase (keep a copy somewhere safe and separate). If both keys are
 * lost, no installed app will accept another update, and every computer has to be installed by hand again.
 */
const crypto = require("crypto");
const fs = require("fs");
const os = require("os");
const path = require("path");
const readline = require("readline");

const ROOT = path.resolve(__dirname, "..");
const KEY_DIR = process.env.HRMS_KEY_DIR || path.join(os.homedir(), ".hrms-release");
const PUBLIC_FILE = path.join(ROOT, "shared", "updater", "keys.js");
const MIN_PASSPHRASE = 10;

/** Ask without showing what is typed. */
const askHidden = (question) => new Promise((resolve) => {
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
  process.stdout.write(question);
  rl._writeToOutput = () => {};
  rl.question("", (answer) => { rl.close(); process.stdout.write("\n"); resolve(answer); });
});

const passphrase = async (confirm) => {
  if (process.env.HRMS_KEY_PASSPHRASE) return process.env.HRMS_KEY_PASSPHRASE;
  const first = await askHidden("Passphrase for the signing keys: ");
  if (confirm && (await askHidden("Type it again: ")) !== first) throw new Error("The two passphrases differ.");
  return first;
};

const makeKeys = ({ keyDir, publicFile, secret, year = new Date().getFullYear() }) => {
  if (!secret || secret.length < MIN_PASSPHRASE) throw new Error(`Use a passphrase of at least ${MIN_PASSPHRASE} characters.`);
  const ids = ["a", "b"].map((letter) => `hrms-${year}-${letter}`);
  const files = ids.map((id) => path.join(keyDir, `${id}.pem`));
  // Never replace keys: apps already installed only accept the ones they carry.
  if (fs.existsSync(keyDir) && fs.readdirSync(keyDir).some((n) => n.endsWith(".pem"))) {
    throw new Error(`Signing keys already exist in ${keyDir}. They were left untouched.`);
  }
  fs.mkdirSync(keyDir, { recursive: true });
  const publicKeys = ids.map((id, i) => {
    const pair = crypto.generateKeyPairSync("ed25519", {
      publicKeyEncoding: { type: "spki", format: "pem" },
      privateKeyEncoding: { type: "pkcs8", format: "pem", cipher: "aes-256-cbc", passphrase: secret },
    });
    fs.writeFileSync(files[i], pair.privateKey, { mode: 0o600, flag: "wx" });
    return { id, publicKey: pair.publicKey };
  });
  const text = fs.readFileSync(publicFile, "utf8").replace(/module\.exports = [\s\S]*$/, `module.exports = ${JSON.stringify(publicKeys, null, 2)};\n`);
  fs.writeFileSync(publicFile, text);
  return { ids, files };
};

if (require.main === module) {
  (async () => {
    const made = makeKeys({ keyDir: KEY_DIR, publicFile: PUBLIC_FILE, secret: await passphrase(true) });
    require("child_process").execFileSync(process.execPath, [path.join(__dirname, "sync-client.js")], { stdio: "inherit" });
    console.log(`\nPrivate keys: ${made.files.join("\n              ")}`);
    console.log("BACK UP that folder now, and keep the passphrase safe.");
    console.log("Public keys were written to shared/updater/keys.js (commit that file).");
  })().catch((e) => { console.error(`\n${e.message}`); process.exit(1); });
}

module.exports = { makeKeys, passphrase, KEY_DIR };
