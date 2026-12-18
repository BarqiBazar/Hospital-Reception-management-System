import { apiClient } from "../../../utils/api/apiClient";

/**
 * Laboratory module API (server/lm, mounted under /lms). Every call is authenticated by the same HMS
 * session; the server decides what the signed-in account may do.
 */
const enc = encodeURIComponent;

export const lmApi = {
    me: async () => (await apiClient.get("lms/me")).data,
    dashboard: async () => (await apiClient.get("lms/dashboard")).data,

    // ---- orders (received from HMS) ----
    listOrders: async ({ orderNumber, patientRef, status, limit, skip } = {}) => {
        const params = {};
        if (orderNumber) params.orderNumber = orderNumber;
        if (patientRef) params.patientRef = patientRef;
        if (status) params.status = status;
        if (limit) params.limit = limit;
        if (skip) params.skip = skip;
        const data = (await apiClient.get("lms/orders", { params })).data;
        const rows = data.orders || [];
        if (data.total != null) rows.total = data.total;       // set only when nothing is filtered: how many orders exist in all
        return rows;
    },
    getOrder: async (transactionId) => (await apiClient.get(`lms/orders/${enc(transactionId)}`)).data.order,
    /** What the patient was charged and paid (read from the HMS transaction; the laboratory stores none of it). */
    orderPayment: async (transactionId) => ((await apiClient.get(`lms/orders/${enc(transactionId)}`)).data.order || {}).payment || null,
    /** Reception: the laboratory catalogue for Patient Registration (group, subgroup, test, code, price; prices come from Hospital Setup). */
    registrationCatalogue: async () => (await apiClient.get("lms/catalogue/registration")).data,
    orderDetail: async (transactionId) => (await apiClient.get(`lms/orders/${enc(transactionId)}/detail`)).data,

    // Super Admin: re-examine recent HMS laboratory transactions and create any missing orders.
    reconcile: async (days = 7) => (await apiClient.post("lms/orders/reconcile", { days })).data,

    // ---- samples ----
    registerSample: async (transactionId, body) => (await apiClient.post(`lms/orders/${enc(transactionId)}/samples`, body)).data.sample,
    /** Register AND mark received + processing in one action (the technician registers at the bench). Returns { sample, progress, advanced, note }; `note` says what was not done. */
    registerSampleAndStart: async (transactionId, body) => (await apiClient.post(`lms/orders/${enc(transactionId)}/samples`, { ...body, startNow: true })).data,
    listSamples: async ({ status, patientRef, orderNumber, limit, skip } = {}) => {
        const params = {};
        if (status) params.status = status;
        if (patientRef) params.patientRef = patientRef;
        if (orderNumber) params.orderNumber = orderNumber;
        if (limit) params.limit = limit;
        if (skip) params.skip = skip;
        const data = (await apiClient.get("lms/samples", { params })).data;
        const rows = data.samples || [];
        if (data.total != null) rows.total = data.total;       // set only when nothing is filtered: how many samples exist in all
        return rows;
    },
    sampleByBarcode: async (value) => (await apiClient.get(`lms/samples/by-barcode/${enc(value)}`)).data.sample,
    sampleLabel: async (sampleId) => (await apiClient.get(`lms/samples/${enc(sampleId)}/label`)).data.label,
    sampleAction: async (sampleId, action, body) => (await apiClient.post(`lms/samples/${enc(sampleId)}/${action}`, body || {})).data.sample,

    // ---- results (Phase 4): search, open, draft, submit, corrections. A submitted result is read-only. ----
    results: {
        desks: async () => (await apiClient.get("lms/results/desks")).data.desks || [],
        /** Work ready for result entry, without typing a search (same row shape as search). */
        waiting: async () => (await apiClient.get("lms/results/waiting")).data.orders || [],
        search: async (q) => {
            const params = {};
            for (const k of ["orderNumber", "patientRef", "token", "desk", "month"]) if (q && q[k]) params[k] = q[k];
            return (await apiClient.get("lms/results/search", { params })).data.orders || [];
        },
        get: async (tx, line) => (await apiClient.get(`lms/orders/${enc(tx)}/lines/${line}/result`)).data,
        version: async (tx, line, n) => (await apiClient.get(`lms/orders/${enc(tx)}/lines/${line}/result/versions/${n}`)).data.version,
        check: async (tx, line, values) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/result/check`, { values })).data,
        saveDraft: async (tx, line, values, expectedRev) => (await apiClient.put(`lms/orders/${enc(tx)}/lines/${line}/result/draft`, { values, expectedRev })).data,
        submit: async (tx, line, expectedRev) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/result/submit`, { expectedRev })).data,
        startCorrection: async (tx, line, reason, expectedRev) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/result/correction`, { reason, expectedRev })).data,
        saveCorrection: async (tx, line, values, expectedRev) => (await apiClient.put(`lms/orders/${enc(tx)}/lines/${line}/result/correction/draft`, { values, expectedRev })).data,
        submitCorrection: async (tx, line, expectedRev) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/result/correction/submit`, { expectedRev })).data,
        discardCorrection: async (tx, line, expectedRev) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/result/correction/discard`, { expectedRev })).data,
    },

    // ---- reports (Phase 5): manual approval, PDF, delivery to reception ----
    reports: {
        worklist: async (q = {}) => {
            const params = {}; for (const k of ["stage", "orderNumber", "patientRef", "skip", "limit"]) if (q[k]) params[k] = q[k];
            const data = (await apiClient.get("lms/reports/worklist", { params })).data;
            const rows = data.rows || [];
            rows.scanned = data.scanned; rows.more = data.more; if (data.total != null) rows.total = data.total;   // paging facts ride on the array
            return rows;
        },
        get: async (tx, line) => (await apiClient.get(`lms/orders/${enc(tx)}/lines/${line}/report`)).data,
        approve: async (tx, line, expectedVersion, note, pathologistCode) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/report/approve`, { expectedVersion, note, pathologistCode })).data,
        revoke: async (tx, line, reason) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/report/revoke`, { reason })).data,
        generate: async (tx, line, design) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/report/generate`, design ? { design } : {})).data,
        /** Outer report designs the technician may choose from, and the hospital default. */
        designs: async () => (await apiClient.get("lms/reports/designs")).data,
        /** The design chosen for an order (before result entry): { design, selected, needsChoice, designs, defaultDesign }. */
        orderDesign: async (tx) => (await apiClient.get(`lms/orders/${enc(tx)}/design`)).data,
        setOrderDesign: async (tx, design) => (await apiClient.put(`lms/orders/${enc(tx)}/design`, { design })).data,
        /** DEMO report in a design (invented data, nothing stored). */
        designSample: async (id) => (await apiClient.get(`lms/reports/designs/${enc(id)}/sample`, { responseType: "blob" })).data,
        /** Preview / print copy in the chosen design, rendered from the stored result (nothing is written). */
        preview: async (tx, line, design) => (await apiClient.get(`lms/orders/${enc(tx)}/lines/${line}/report/preview`, { params: design ? { design } : {}, responseType: "blob" })).data,
        publish: async (tx, line) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/report/publish`, {})).data,
        /** The PDF as a Blob (the file is fetched with the session token, never by a public URL). */
        file: async (tx, line, reportNo) => (await apiClient.get(`lms/orders/${enc(tx)}/lines/${line}/report/file`, { params: reportNo ? { reportNo } : {}, responseType: "blob" })).data,
        // reception: only published reports
        desk: async (q = {}) => { const params = {}; for (const k of ["stage", "orderNumber", "patientRef"]) if (q[k]) params[k] = q[k]; return (await apiClient.get("lms/reports/desk", { params })).data.reports || []; },
        /** Reception: every test line of the matching orders with its real status (status only until the laboratory releases the report). */
        deskSearch: async (q = {}) => { const params = {}; for (const k of ["orderNumber", "patientRef", "patientName", "token", "test", "from", "to", "status", "referredBy", "referralType", "limit", "skip", "q"]) if (q[k]) params[k] = q[k]; const data = (await apiClient.get("lms/reports/desk/search", { params })).data; const rows = data.rows || []; rows.scanned = data.scanned; rows.more = data.more; if (data.total != null) rows.total = data.total; return rows; },
        deskFile: async (tx, line) => (await apiClient.get(`lms/reports/desk/${enc(tx)}/${line}/file`, { responseType: "blob" })).data,
        confirm: async (tx, line) => (await apiClient.post(`lms/reports/desk/${enc(tx)}/${line}/confirm`, {})).data,
        /** Send / resend the published report to the patient (link + e-mail). `email` is optional (the saved address is used). */
        portalResend: async (tx, line, email) => (await apiClient.post(`lms/orders/${enc(tx)}/lines/${line}/report/portal/resend`, email ? { email } : {})).data,
        deskPortalResend: async (tx, line, email) => (await apiClient.post(`lms/reports/desk/${enc(tx)}/${line}/portal/resend`, email ? { email } : {})).data,
        // Administrator: the Laboratory Reports page (Super Admin only; every report, results with units and reference ranges)
        adminSearch: async (q = {}) => { const params = {}; for (const k of ["orderNumber", "patientRef", "patientName", "token", "test", "from", "to", "status", "referredBy", "referralType", "limit", "skip", "q"]) if (q[k]) params[k] = q[k]; const data = (await apiClient.get("lms/reports/admin/search", { params })).data; const rows = data.rows || []; rows.scanned = data.scanned; rows.more = data.more; if (data.total != null) rows.total = data.total; return rows; },
        adminDetail: async (tx, line) => (await apiClient.get(`lms/reports/admin/${enc(tx)}/${line}`)).data,
        adminFile: async (tx, line) => (await apiClient.get(`lms/reports/admin/${enc(tx)}/${line}/file`, { responseType: "blob" })).data,
    },

    // ---- configuration (read: technician + Super Admin; change: Super Admin) ----
    config: {
        list: async (path) => (await apiClient.get(`lms/config/${path}`)).data,
        create: async (path, body) => (await apiClient.post(`lms/config/${path}`, body)).data,
        update: async (path, code, body) => (await apiClient.put(`lms/config/${path}/${enc(code)}`, body)).data,
        setActive: async (path, code, active) => (await apiClient.post(`lms/config/${path}/${enc(code)}/active`, { active })).data,
        /** Permanent delete (only the lists that offer it: technicians, pathologists). Refused (409) while still in use. */
        remove: async (path, code) => (await apiClient.delete(`lms/config/${path}/${enc(code)}`)).data.removed,
        templateStarters: async () => (await apiClient.get("lms/config/template-starters")).data.starters,
        templateFromStarter: async (body) => (await apiClient.post("lms/config/templates/from-starter", body)).data.template,
        templateVersion: async (code, n) => (await apiClient.get(`lms/config/templates/${enc(code)}/versions/${n}`)).data.version,
        deleteTemplate: async (code) => (await apiClient.delete(`lms/config/templates/${enc(code)}`)).data.removed,
        label: async () => (await apiClient.get("lms/config/label")).data.label,
        saveLabel: async (body) => (await apiClient.put("lms/config/label", body)).data.label,
        reportSettings: async () => (await apiClient.get("lms/config/report")).data.report,
        saveReportSettings: async (body) => (await apiClient.put("lms/config/report", body)).data.report,
        /** Patient report e-mail: { settings: { apiBase, mailbox, hasKey, keyHint, configured }, outbox: { queued, uploading, failedCount, failed[] } }. The key is never returned. */
        portal: async () => (await apiClient.get("lms/config/portal")).data,
        savePortal: async (body) => (await apiClient.put("lms/config/portal", body)).data,
        retryPortalFailed: async () => (await apiClient.post("lms/config/portal/retry-failed", {})).data,
        unlockPortal: async (password) => (await apiClient.post("lms/config/portal/unlock", { password })).data,
        reportDesigns: async () => (await apiClient.get("lms/config/report/designs")).data,
        saveReportDesigns: async (body) => (await apiClient.put("lms/config/report/designs", body)).data,
        reportDesignSample: async (id) => (await apiClient.get(`lms/config/report/designs/${enc(id)}/sample`, { responseType: "blob" })).data,
        /** One-time helper: equal field prices (adding up to each test's current price) for every test that has none yet. `dryRun` only reports. */
        priceAllByField: async (dryRun = false) => (await apiClient.post("lms/config/tests/price-by-field", { dryRun })).data,
        /** Suggested, test-specific dropdown options for findings still typed as free text (Super Admin; dryRun only reports). */
        applyResultOptions: async (dryRun = false) => (await apiClient.post("lms/config/tests/result-options", { dryRun })).data,
        // Field prices and the minimum percentage are saved WITH the test (config.update("tests", code, { fieldPrices, minPricePercent })):
        // there are no separate attribute records or endpoints any more.
        catalogue: async () => (await apiClient.get("lms/config/catalogue")).data,
        setPrice: async (id, price, confirmZero = false) => (await apiClient.put(`lms/config/catalogue/${enc(id)}/price`, { price, confirmZero })).data,
        /** Add a NEW billable test (name + price) to Hospital Setup. */
        addCatalogueItem: async (name, price, confirmZero = false) => (await apiClient.post("lms/config/catalogue", { name, price, confirmZero })).data.item,
        removeCatalogueItem: async (id) => (await apiClient.delete(`lms/config/catalogue/${enc(id)}`)).data.removed,
        deleteTest: async (code) => (await apiClient.delete(`lms/config/tests/${enc(code)}`)).data.removed,
        /** The default laboratory package (categories, sample types, templates, tests, priced catalogue): what's missing vs. installed. */
        defaultsStatus: async () => (await apiClient.get("lms/config/defaults")).data,
        /** Adds whatever the default package has that this hospital is missing. Never changes or removes anything that already exists. */
        applyDefaults: async (dryRun = false) => (await apiClient.post("lms/config/defaults/apply", { dryRun })).data,
    },

    // ---- Super Admin: backup monitoring and control ----
    backupStatus: async () => (await apiClient.get("lms/backup/status")).data,
    runBackup: async () => (await apiClient.post("lms/backup/run", {})).data,
    restoreTest: async () => (await apiClient.post("lms/backup/restore-test", {})).data,
    restoreMissing: async () => (await apiClient.post("lms/backup/restore", { confirm: "RESTORE" })).data,

    audit: async (limit = 100) => (await apiClient.get("lms/audit", { params: { limit } })).data.entries || [],
};

export const errorText = (error, fallback = "Something went wrong") => error?.response?.data?.message || error?.message || fallback;
/** The field the server complained about (validation errors), for pointing at an input. */
export const errorField = (error) => error?.response?.data?.details?.field || null;
/** The structured details of a server error (e.g. the list of validation errors of a refused submission). */
export const errorDetails = (error) => error?.response?.data?.details || null;
export const errorCode = (error) => error?.response?.data?.code || null;
