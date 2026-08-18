import { setCols } from "@/utils/escpos";
import { loadBitonal } from "@/utils/escposRaster";
import { AJK_HEALTH_LOGO, AJK_STATE_LOGO } from "@/assets/ajkLogos";

// The user's chosen default printer for this machine (empty = "ask every time" via the OS dialog).
const getSelectedPrinter = async () => {
    try {
        const cs = await window.electronAPI?.getClientSettings?.();
        return cs?.defaultPrinter || "";
    } catch { return ""; }
};

// Is this desk's printer a raw ESC/POS receipt printer? Defaults to TRUE when a printer is selected,
// because that is the deployed configuration: the receipt printer runs on Microsoft's
// "Generic / Text Only" driver (SEWOO's signed package cannot be installed on Windows 10/11), and that
// driver discards every graphic and has no cutter support. A desk with a proper graphical driver can
// turn this off in the Printer screen and get the HTML path instead.
const useRawEscpos = async () => {
    try {
        const cs = await window.electronAPI?.getClientSettings?.();
        return cs?.thermalRaw !== false;
    } catch { return true; }
};

/**
 * Layout options for the ESC/POS composers, read from this desk's settings.
 *
 * `qrBeside` sits the QR to the RIGHT of the patient's details. The band is composed as a single
 * raster image (GS v 0) because the printer cannot lay out two columns itself — page mode, the
 * ESC/POS feature that would allow it, is optional and this printer ignores it. Turning the option
 * off falls back to the printer-drawn QR centred below the details.
 */
export const escposLayout = async () => {
    try {
        const cs = await window.electronAPI?.getClientSettings?.();
        // Set the paper width BEFORE composing: every helper measures against it, and a mismatch is
        // not cosmetic — the printer wraps the overflow mid-word and drags the rest of the slip out
        // of alignment. The deployed Sewoo measured 42 columns, not the nominal 48.
        setCols(cs?.paperCols || 42);
        // Decode the emblems once here rather than inside the composers: decoding is asynchronous
        // (an Image has to load) and the composers are synchronous byte builders. Cached after the
        // first print, so this costs nothing from the second slip onwards.
        // Both emblems, one either side of the identity. 52 dots (~6.5mm) rather than 64: with two of
        // them the centre column has to hold the hospital name, the district AND the authority line,
        // and every dot given to an emblem is a dot that column loses.
        const wantLogos = cs?.slipLogos !== false;
        const [left, right] = wantLogos
            // Threshold 170, not the 200 default: these emblems are JPEGs, and JPEG leaves a halo of
            // light grey around every green edge. At 200 that halo becomes ink and the emblem prints
            // muddy; at 170 the solid green (luminance ~90) still prints and the halo does not.
            ? await Promise.all([loadBitonal(AJK_HEALTH_LOGO, 56, 56, 170), loadBitonal(AJK_STATE_LOGO, 56, 56, 170)])
            : [null, null];
        return {
            qrBeside: cs?.qrBeside !== false,
            // Blank inches left for the doctor. `?? ` not `|| ` — 0 is a real choice (no area at all).
            writingInches: cs?.writingInches ?? 8,
            logos: { left, right },
        };
    } catch {
        setCols(42);
        return { qrBeside: true, writingInches: 8, logos: { left: null, right: null } };
    }
};

/**
 * Print a slip as raw ESC/POS — the printer draws the QR itself and cuts on command.
 *
 * @param {Uint8Array} bytes composed by features/feecollection/escposSlips
 * @returns {Promise<boolean>} true when the spooler accepted it
 */
export const printEscpos = async (bytes) => {
    if (!bytes || !bytes.length) return false;
    const device = await getSelectedPrinter();
    if (!device || !window.electronAPI?.printRaw) return false;
    if (!(await useRawEscpos())) return false;
    try {
        const res = await window.electronAPI.printRaw({ data: Array.from(bytes), deviceName: device });
        if (!res?.success) console.error("Raw ESC/POS print failed:", res?.reason);
        return !!res?.success;
    } catch (e) {
        console.error("Raw ESC/POS print threw:", e);
        return false;
    }
};

// Open a print window carrying all app stylesheets and trigger the OS print dialog (fallback path).
// Thermal roll geometry — keep in step with the silent path in main.js.
const ROLL_W_MM = 80;
const ROLL_MARGIN_MM = 2;
const ROLL_MAX_H_MM = 1200;
// Trailing FEED — the cutter sits ~10-15mm past the print head, so a page ending exactly at the last
// line leaves that line inside the mechanism. Keep in step with main.js.
const ROLL_FEED_MM = 16;

/**
 * Open a print window carrying all app stylesheets and trigger the OS print dialog (fallback path).
 *
 * The page box is set in two steps: render at roll WIDTH with a generous height, measure what was laid
 * out, then restate `@page` at exactly that height so the driver cuts right after the last line.
 * (`size: 80mm auto` reads correctly but is invalid CSS — a length cannot be mixed with the `auto`
 * keyword — so the browser drops the declaration and falls back to the default paper.)
 */
const printViaDialog = (innerHTML, title = "Receipt") => {
    const printWindow = window.open('', '_blank');
    const currentStylesheets = Array.from(
        document.querySelectorAll('link[rel="stylesheet"], style')
    ).map((style) => style.outerHTML);

    printWindow.document.open();
    printWindow.document.write(`
    <html>
      <head>
        <title>${title}</title>
        ${currentStylesheets.join('\n')}
        <style id="hms-page-box">
          html, body { margin: 0; padding: 0; font-family: 'Inter', sans-serif; }
          body { width: ${ROLL_W_MM - ROLL_MARGIN_MM * 2}mm; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          @page { size: ${ROLL_W_MM}mm ${ROLL_MAX_H_MM}mm; margin: ${ROLL_MARGIN_MM}mm; }
          .page-break-after { page-break-after: always; break-after: page; }
        </style>
      </head>
      <body>${innerHTML}<div style="height:${ROLL_FEED_MM}mm"></div></body>
    </html>
  `);
    printWindow.document.close();

    const run = async () => {
        try {
            // Images (the hospital logo is a data-URI) must be decoded before we measure or print —
            // printing an unpainted page is a classic cause of a blank receipt.
            const imgs = [...printWindow.document.images];
            await Promise.all(imgs.map((img) => img.complete
                ? Promise.resolve()
                : new Promise((r) => { img.onload = img.onerror = r; })));
            try { await printWindow.document.fonts.ready; } catch { /* older engines */ }

            const px = printWindow.document.body.scrollHeight;
            const h = Math.min(ROLL_MAX_H_MM, Math.ceil(px * 25.4 / 96) + ROLL_MARGIN_MM * 2 + 2);
            const box = printWindow.document.getElementById("hms-page-box");
            if (box) {
                box.innerHTML = box.innerHTML.replace(
                    /@page \{[^}]*\}/,
                    `@page { size: ${ROLL_W_MM}mm ${h}mm; margin: ${ROLL_MARGIN_MM}mm; }`
                );
            }
        } catch { /* fall through and print at the render height */ }
        printWindow.focus();
        printWindow.print();
        printWindow.close();
    };
    run();
};

// Print inline-styled HTML. If a default printer is selected for this machine, print silently to it;
// otherwise (or on failure) fall back to the OS print dialog.
export const printHTML = async (innerHTML, title = "Receipt") => {
    if (!innerHTML) return;
    const device = await getSelectedPrinter();
    if (device && window.electronAPI?.printHTML) {
        try {
            const res = await window.electronAPI.printHTML({ html: innerHTML, deviceName: device });
            if (res?.success) return;
        } catch { /* fall through to the dialog */ }
    }
    printViaDialog(innerHTML, title);
};

// Print a specific DOM element.
export const printElement = (el, title = "Receipt") => {
    if (el) printHTML(el.innerHTML, title);
};

// Backward-compatible: print the well-known #recipt-content node.
export const printReceipt = () => {
    const printContent = document.getElementById('recipt-content');
    if (printContent) printHTML(printContent.innerHTML, "Receipt");
};

// ---- Full-page (A5/A4/Legal) printing — for government forms, not the 80mm receipt roll ----
// Unlike printHTML above, this always prints at a real, fixed page size to an EXPLICITLY chosen
// printer (no silent default, no roll-height math) — used by PagePrintDialog.

/** Silently print `innerHTML` to `deviceName` at a real page size (default A5). */
export const printPage = async (innerHTML, { deviceName, pageSize = "A5" } = {}) => {
    if (!innerHTML || !window.electronAPI?.printPage) return { success: false, reason: "unavailable" };
    return window.electronAPI.printPage({ html: innerHTML, deviceName, pageSize });
};

/** Render `innerHTML` to a PDF at a real page size and let the user Save As. */
export const downloadPdf = async (innerHTML, { pageSize = "A5", filename = "report.pdf" } = {}) => {
    if (!innerHTML || !window.electronAPI?.savePDF) return { success: false, reason: "unavailable" };
    return window.electronAPI.savePDF({ html: innerHTML, pageSize, filename });
};
