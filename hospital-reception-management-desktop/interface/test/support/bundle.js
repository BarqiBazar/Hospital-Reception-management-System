/**
 * Loads app screen files (JSX with "@/..." imports) into a node test, bundled the way the app bundles them.
 * The settings context is replaced by an empty one: components under test get their settings as a prop.
 */
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = fileURLToPath(new URL("../..", import.meta.url));

/** `contents` is the source of a small module that re-exports what the test needs; returns its exports. */
export const loadFromApp = async (contents) => {
  const out = await build({
    stdin: { contents, resolveDir: root, loader: "js" },
    bundle: true, write: false, format: "cjs", platform: "node", packages: "external", jsx: "automatic", logLevel: "silent",
    plugins: [{
      name: "app-paths",
      setup(b) {
        b.onResolve({ filter: /^@\/context\/SettingsContext$/ }, () => ({ path: "settings", namespace: "stub" }));
        b.onLoad({ filter: /.*/, namespace: "stub" }, () => ({
          contents: `import { createContext } from "react"; export const SettingsContext = createContext({ settings: {} });`,
          resolveDir: root,
        }));
        b.onResolve({ filter: /^@\// }, (a) => b.resolve(`./src/${a.path.slice(2)}`, { kind: a.kind, resolveDir: root }));
      },
    }],
  });
  const module = { exports: {} };
  new Function("module", "exports", "require", out.outputFiles[0].text)(module, module.exports, createRequire(import.meta.url));
  return module.exports;
};
