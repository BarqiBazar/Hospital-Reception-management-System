// The user's chosen default printer for this machine (empty = "ask every time" via the OS dialog).
const getSelectedPrinter = async () => {
    try {
        const cs = await window.electronAPI?.getClientSettings?.();
        return cs?.defaultPrinter || "";
    } catch { return ""; }
};

// Open a print window carrying all app stylesheets and trigger the OS print dialog (fallback path).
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
        <style>
          html, body { height: 100%; margin: 0; padding: 0; font-family: 'Inter', sans-serif; }
          * { -webkit-print-color-adjust: exact !important; print-color-adjust: exact !important; }
          @page { size: A4; margin: 12mm; }
          .page-break-after { page-break-after: always; break-after: page; }
        </style>
      </head>
      <body>${innerHTML}</body>
    </html>
  `);
    printWindow.document.close();
    printWindow.focus();
    printWindow.print();
    printWindow.close();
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
