# Hospital Laboratory (Laboratory Desk)

A screen-only Electron app, built the same way as the Reception client. It has no server and no database: it talks over
HTTP to the Server Station (same login, same data).

## DO NOT edit `src/` here

`src/` is a **generated copy** of `hospital-reception-management-desktop/interface/src`. Edit screens only in the
server app's `interface/src`; this folder is overwritten from it every time you run:

| Command (in this folder) | What it does |
|---|---|
| `npm start` | copy the screens, build, open the app |
| `npm run build-interface` | copy the screens and build into `interface-dist/` |
| `npm run dist` | copy, build and make the Windows installer |
| `npm run sync-interface` | only copy the screens |

From the monorepo root: `npm run sync:lab`, `npm run build:lab`, `npm run start:lab`, `npm run dist:lab`, and
`npm run check:sync` (fails if the Reception client or this app is out of step with the server).

Everything outside `src/` (`main.js`, `preload.js`, `index.html`, `vite.config.mjs`, `package.json`, `assets/`) is this
app's own and is not touched by the copy. Tests for the shared screens live in the server app's `interface/test`.
