/**
 * Teaches electron-updater to read our signed release file. It asks `<address>/release.json`, accepts it only if the
 * signature is good, and hands back exactly one file: the installer for this app and install kind. The library then
 * downloads it and refuses it unless its SHA-512 matches the signed value.
 */
const { verifyRelease, selectFile } = require("./release");

/** `Provider` is electron-updater's base class (passed in so this file can be tested without the library's Electron). */
const createProviderClass = (Provider) => class HmsProvider extends Provider {
  constructor(options, updater, runtimeOptions) {
    super(runtimeOptions);
    this.options = options;
    this.base = new URL(`${String(options.url).replace(/\/+$/, "")}/`);
  }

  async getLatestVersion() {
    const { app, kind, keys } = this.options;
    const url = new URL("release.json", this.base);
    url.search = new URLSearchParams({ app, kind }).toString();
    const release = verifyRelease(await this.httpRequest(url), keys);
    const file = selectFile(release, { app, kind });
    if (!file) throw new Error(`Version ${release.version} has no installer for this computer.`);
    return {
      version: release.version,
      releaseDate: release.published,
      path: file.name,
      sha512: file.sha512,
      files: [{ url: file.name, sha512: file.sha512, size: file.size }],
    };
  }

  resolveFiles(info) {
    return info.files.map((f) => ({ url: new URL(encodeURIComponent(f.url), this.base), info: f }));
  }
};

module.exports = { createProviderClass };
