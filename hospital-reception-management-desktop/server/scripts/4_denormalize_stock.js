/**
 * One-time script to denormalize full product and distributor objects into each stock record.
 * - Embeds the latest product as `product` and distributor as `distributor` for every stock.
 * - Only updates if objects are missing or outdated.
 * - Safe to run multiple times.
 */

const path = require("path");
const os = require("os");
const pouchDB = require("pouchdb");
const fs = require("fs");

// PLATFORM-SAFE DB PATH SETUP (as in your scripts)
let appDataPath;
if (process.platform === "win32") {
    appDataPath = path.join(process.env.APPDATA, "clinic-management-system", "server", "databases");
} else {
    const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    appDataPath = path.join(xdgDataHome, "clinic-management-system", "server", "databases");
}

// Safety: Check that the databases exist
const stockPath = path.join(appDataPath, "stock");
const productsPath = path.join(appDataPath, "products");
const distributorsPath = path.join(appDataPath, "distributors");

if (!fs.existsSync(stockPath)) {
    console.error("Stock database not found at:", stockPath);
    process.exit(1);
}
if (!fs.existsSync(productsPath)) {
    console.error("Products database not found at:", productsPath);
    process.exit(1);
}
if (!fs.existsSync(distributorsPath)) {
    console.error("Distributors database not found at:", distributorsPath);
    process.exit(1);
}

const dbStock = new pouchDB(stockPath);
const dbProducts = new pouchDB(productsPath);
const dbDistributors = new pouchDB(distributorsPath);

async function denormalizeProductDistributorInStock() {
    try {
        let skip = 0;
        const BATCH_SIZE = 500;
        let hasMore = true;
        let totalUpdated = 0, totalSkipped = 0, totalFailed = 0;

        while (hasMore) {
            const stockBatch = await dbStock.allDocs({
                include_docs: true,
                skip,
                limit: BATCH_SIZE,
            });

            if (stockBatch.rows.length === 0) break;
            skip += stockBatch.rows.length;

            // Gather all unique product_ids and distributor_ids in this batch
            const productIds = [...new Set(stockBatch.rows.map(row => row.doc.product_id).filter(Boolean))];
            const distributorIds = [...new Set(stockBatch.rows.map(row => row.doc.distributor_id).filter(Boolean))];

            // Bulk fetch products
            const productsMap = {};
            if (productIds.length > 0) {
                const productBatch = await dbProducts.allDocs({
                    keys: productIds,
                    include_docs: true,
                });
                for (const row of productBatch.rows) {
                    if (row.doc) {
                        productsMap[row.doc._id] = row.doc;
                    }
                }
            }
            // Bulk fetch distributors
            const distributorsMap = {};
            if (distributorIds.length > 0) {
                const distributorBatch = await dbDistributors.allDocs({
                    keys: distributorIds,
                    include_docs: true,
                });
                for (const row of distributorBatch.rows) {
                    if (row.doc) {
                        distributorsMap[row.doc._id] = row.doc;
                    }
                }
            }

            // Prepare stocks for update
            const stocksToUpdate = [];
            for (const row of stockBatch.rows) {
                const stock = row.doc;
                if (!stock || stock._deleted || !stock.product_id || !stock.distributor_id) {
                    totalSkipped++;
                    continue;
                }
                const productDoc = productsMap[stock.product_id];
                const distributorDoc = distributorsMap[stock.distributor_id];
                if (!productDoc || !distributorDoc) {
                    console.warn(`Missing product/distributor for stock ${stock._id}, skipping.`);
                    totalSkipped++;
                    continue;
                }

                // Update only if missing or changed
                if (
                    !stock.product ||
                    !stock.distributor ||
                    stock.product._id !== productDoc._id ||
                    stock.distributor._id !== distributorDoc._id ||
                    JSON.stringify(stock.product) !== JSON.stringify(productDoc) ||
                    JSON.stringify(stock.distributor) !== JSON.stringify(distributorDoc)
                ) {
                    stock.product = { ...productDoc };
                    stock.distributor = { ...distributorDoc };
                    stocksToUpdate.push(stock);
                } else {
                    totalSkipped++;
                }
            }

            // Bulk update this batch
            if (stocksToUpdate.length > 0) {
                try {
                    const updateResult = await dbStock.bulkDocs(stocksToUpdate);
                    const errors = updateResult.filter(res => res.error);
                    totalUpdated += (stocksToUpdate.length - errors.length);
                    totalFailed += errors.length;
                    if (errors.length > 0) {
                        errors.forEach(err =>
                            console.error(`Failed to update stock ${err.id}: ${err.reason}`)
                        );
                    }
                } catch (err) {
                    totalFailed += stocksToUpdate.length;
                    console.error("Bulk update failed:", err);
                }
            }
            hasMore = stockBatch.rows.length === BATCH_SIZE;
        }

        console.log("---------- SUMMARY ----------");
        console.log(`Updated: ${totalUpdated}`);
        console.log(`Skipped (up-to-date or missing product/distributor): ${totalSkipped}`);
        console.log(`Failed: ${totalFailed}`);
        console.log("---------- DONE ----------");
    } catch (err) {
        console.error("Major error during product/distributor denormalization:", err);
    }
}

// Run the script
denormalizeProductDistributorInStock();
