# Database One-time Migration & Denormalization Scripts

_NOTE: Do not run these scripts!_

## **Overview**

This directory contains important **one-time scripts** for data correction, denormalization, and database migration in the Clinic Management System.
These scripts are necessary to maintain **data consistency**, enable **faster queries**, and improve application stability as the data model evolves.

---

## **Why These Scripts Exist**

* **Schema Evolution**: As the application grows, new requirements may demand denormalizing previously normalized data (for UI speed, offline sync, or simplified queries).
* **Legacy Data Fixes**: Some bugs or past architectural choices require a one-time fix or migration (e.g., flattening nested names, embedding full objects for display).
* **Consistency Across Documents**: Denormalization ensures that related data (like product info in stock, or patient info in appointments) is always present and up to date for each document.

**Note:**
These scripts are **NOT** part of the main application runtime—they are **one-time, batch tools** for developers/administrators.

---

## **When & How to Run These Scripts**

* **Run After Major Model Changes:** When you upgrade the database schema (e.g., you change from storing `product_id` to embedding the full `product` object).
* **One Time per Migration:** Generally, **run once** after deployment/upgrade. You may re-run if new data is imported or if a migration fails.
* **Safe to Re-run:** All scripts are **idempotent**—they check if data is already up to date and only update if required.
* **Not for Regular Use:** Do not schedule these scripts to run automatically or as a cron job.

**Estimated Time:**

* Scripts process in **batches** (usually 500 at a time) and log progress.
* Total time depends on your data size, but most scripts finish within a few seconds to a few minutes for typical installations.

---

## **How to Run**

1. **Ensure Node.js is installed** on your server or development machine.

2. **Stop the main application** if you are running it in single-user mode or want to avoid race conditions (optional, but safer for large updates).

3. **Navigate to your scripts directory** (usually `/scripts` or where you placed these tools).

4. **Run the desired script:**

   ```sh
   node script-name.js
   ```

   Example:

   ```sh
   node 1-inject-category-in-product.js
   node 2-fix-product-names.js
   node 3-denormalize-patient-in-appointments.js
   node 4-denormalize-product-distributor-in-stock.js
   ```

5. **Monitor output** for errors, warnings, or completion summary.

---

## **Script Catalog & Responsibilities**

| Script Filename                               | Purpose / Description                                                                                       |
| --------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| `1-inject-category-in-product.js`             | Embeds the full category object into each product document. Needed after category structure changes.        |
| `2-fix-product-names.js`                      | Fixes malformed product name fields (e.g., changes `{name: {productName:...}}` to a flat string).           |
| `3-denormalize-patient-in-appointments.js`    | Embeds the full patient object into each appointment document, for fast access and historical consistency.  |
| `denormalize-product-distributor-in-stock.js` | Embeds the full product and distributor objects into every stock document, for faster UI and fewer lookups. |

---

## **Best Practices for Future Developers**

* **Denormalize only when needed:**
  Only embed data if query speed and data availability outweigh the risk of stale data.
  For data that changes often (like prices, addresses), prefer references unless UX demands otherwise.

* **Scripts must be idempotent:**
  Always design migration scripts so that running them multiple times will not corrupt or duplicate data.

* **Document all changes:**
  After running any migration, log the migration, script version, and date in your project logs or documentation.

* **Version Control:**
  Keep scripts under version control (`git`) and update them whenever you change your data model.

---

## **What If the Data Model Changes Again?**

* **Write new scripts:**
  Do **not** modify existing scripts for new migrations; instead, create a new, dedicated script for every structural change.
* **Test on a backup:**
  Always test migration scripts on a **database backup** before running on production data.

---

## **Sample Output**

Each script prints a **summary**:

```
---------- SUMMARY ----------
Updated: 123
Skipped (up-to-date or missing data): 12
Failed: 0
---------- DONE ----------
```

If you see `Failed: X`, review and resolve issues before proceeding.

---

## **Contact**

For questions about these scripts, contact the project maintainer or your DevOps lead.

---

### **TL;DR**

* **Run these scripts only when upgrading or fixing data.**
* **Always check output for errors or skipped records.**
* **Document migrations.**
* **Keep scripts and database backups safe!**


