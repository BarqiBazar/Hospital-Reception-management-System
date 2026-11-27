/**
 * Where the server PC looks for new versions: the folder on your website that holds `release.json` and one folder per
 * version, exactly as `node scripts/release.js` produces it. Must be https. While empty, the server cannot check for
 * updates. Example: "https://example.com/hrms"
 */
const WEBSITE = "";

/**
 * HMS_UPDATE_WEBSITE overrides it (used for testing). Whatever the address, nothing is installed unless it is signed
 * with a key in keys.js. Plain http is accepted only for this computer.
 */
const websiteUrl = (env = process.env) => {
  const url = String(env.HMS_UPDATE_WEBSITE || WEBSITE || "").trim().replace(/\/+$/, "");
  if (!url) return "";
  return /^https:\/\//i.test(url) || /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?(\/|$)/i.test(url) ? url : "";
};

module.exports = { WEBSITE, websiteUrl };
