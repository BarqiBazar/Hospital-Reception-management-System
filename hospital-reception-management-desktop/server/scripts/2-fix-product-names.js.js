const PouchDB = require('pouchdb');
const path = require("path");
const os = require("os");

// Reuse your appDataPath logic:
let appDataPath;
if (process.platform === "win32") {
    appDataPath = path.join(process.env.APPDATA, "clinic-management-system", "server", "databases");
} else {
    const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    appDataPath = path.join(xdgDataHome, "clinic-management-system", "server", "databases");
}
const dbProducts = new PouchDB(path.join(appDataPath, "products"));

async function fixProductNames() {
    const allDocs = await dbProducts.allDocs({ include_docs: true });
    let updated = 0;
    for (const row of allDocs.rows) {
        const p = row.doc;
        if (typeof p.name === 'object' && p.name !== null) {
            // Try to use the best available value
            let fixedName = p.name.productName || p.name.nameKey || JSON.stringify(p.name);
            p.name = fixedName;
            await dbProducts.put(p);
            updated++;
            console.log(`Fixed product: ${p._id}, new name: ${fixedName}`);
        }
    }
    console.log(`Total products fixed: ${updated}`);
}

fixProductNames();
