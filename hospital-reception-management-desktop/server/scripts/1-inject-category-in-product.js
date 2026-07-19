/**
 * One-time script to denormalize category object into each product.
 * Run with: node scripts/inject-category-in-product.js
 * 
 * This script is production-safe and only adds/updates the `category` field in product docs.
 */

const path = require("path");
const os = require("os");
const pouchDB = require("pouchdb");
const fs = require("fs");

// --- PLATFORM-SAFE DB PATH SETUP (copied from your config) ---
let appDataPath;
if (process.platform === "win32") {
    appDataPath = path.join(process.env.APPDATA, "clinic-management-system", "server", "databases");
} else {
    const xdgDataHome = process.env.XDG_DATA_HOME || path.join(os.homedir(), ".local", "share");
    appDataPath = path.join(xdgDataHome, "clinic-management-system", "server", "databases");
}

// --- Safety: Check that the databases exist ---
const productsPath = path.join(appDataPath, "products");
const categoriesPath = path.join(appDataPath, "categories");

if (!fs.existsSync(productsPath)) {
    console.error("Products database not found at:", productsPath);
    process.exit(1);
}
if (!fs.existsSync(categoriesPath)) {
    console.error("Categories database not found at:", categoriesPath);
    process.exit(1);
}

// --- Open DBs ---
const dbProducts = new pouchDB(productsPath);
const dbCategories = new pouchDB(categoriesPath);

async function denormalizeCategoryInProducts() {
    try {
        let skip = 0;
        const BATCH_SIZE = 500;
        let hasMore = true;
        let totalUpdated = 0, totalSkipped = 0, totalFailed = 0;

        while (hasMore) {
            const productBatch = await dbProducts.allDocs({
                include_docs: true,
                skip,
                limit: BATCH_SIZE,
            });

            if (productBatch.rows.length === 0) break;
            skip += productBatch.rows.length;

            // Gather unique category_ids from this batch
            const categoryIds = [
                ...new Set(productBatch.rows.map(row => row.doc.category_id).filter(Boolean))
            ];

            // Fetch all relevant category docs
            const categoriesMap = {};
            if (categoryIds.length > 0) {
                const categoryBatch = await dbCategories.allDocs({
                    keys: categoryIds,
                    include_docs: true,
                });
                for (const row of categoryBatch.rows) {
                    if (row.doc) {
                        categoriesMap[row.doc._id] = {
                            id: row.doc._id,
                            name: row.doc.name,
                            productCount: row.doc.productCount,
                            createdAt: row.doc.createdAt,
                        };
                    }
                }
            }

            // Prepare product updates
            const productsToUpdate = [];
            for (const row of productBatch.rows) {
                const product = row.doc;
                if (!product || product._deleted || !product.category_id) {
                    totalSkipped++;
                    continue;
                }
                const catObj = categoriesMap[product.category_id];
                if (!catObj) {
                    console.warn(`Category not found for product ${product._id}, skipping.`);
                    totalSkipped++;
                    continue;
                }
                // Add/update the `category` field with only relevant fields
                if (
                    !product.category ||
                    product.category.id !== catObj.id ||
                    product.category.name !== catObj.name ||
                    product.category.productCount !== catObj.productCount ||
                    product.category.createdAt !== catObj.createdAt
                ) {
                    product.category = { ...catObj };
                    productsToUpdate.push(product);
                } else {
                    // Already up to date, skip
                    totalSkipped++;
                }
            }

            // Bulk update this batch
            if (productsToUpdate.length > 0) {
                try {
                    const updateResult = await dbProducts.bulkDocs(productsToUpdate);
                    const errors = updateResult.filter(res => res.error);
                    totalUpdated += (productsToUpdate.length - errors.length);
                    totalFailed += errors.length;
                    if (errors.length > 0) {
                        errors.forEach(err =>
                            console.error(`Failed to update product ${err.id}: ${err.reason}`)
                        );
                    }
                } catch (err) {
                    totalFailed += productsToUpdate.length;
                    console.error("Bulk update failed:", err);
                }
            }
            hasMore = productBatch.rows.length === BATCH_SIZE;
        }

        console.log("---------- SUMMARY ----------");
        console.log(`Updated: ${totalUpdated}`);
        console.log(`Skipped (up-to-date or missing category): ${totalSkipped}`);
        console.log(`Failed: ${totalFailed}`);
        console.log("---------- DONE ----------");
    } catch (err) {
        console.error("Major error during category denormalization:", err);
    }
}

// Run the script
denormalizeCategoryInProducts();
