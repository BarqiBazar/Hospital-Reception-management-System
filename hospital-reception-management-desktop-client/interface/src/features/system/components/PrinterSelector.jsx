import { useState, useEffect, useContext } from "react";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { InputSwitch } from "primereact/inputswitch";
import { SelectButton } from "primereact/selectbutton";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

/**
 * Printer connection + selection — available to every role at their own desk. Shows whether a printer is
 * connected, lists the machine's printers, and lets the user pick which one to print receipts/slips to
 * (stored per-machine). When a printer is selected, printing is silent; otherwise the OS dialog asks.
 */
export const PrinterSelector = () => {
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [printers, setPrinters] = useState(null);
  const [selected, setSelected] = useState("");
  const [busy, setBusy] = useState(false);
  // Raw ESC/POS vs the HTML page. On by default: the deployed receipt printers run on
  // Microsoft's "Generic / Text Only" driver, which drops every graphic and cannot cut.
  const [rawMode, setRawMode] = useState(true);
  // QR beside the patient details vs centred underneath. The side-by-side band is composed as one
  // raster image, because the printer cannot lay out two columns itself.
  const [qrBeside, setQrBeside] = useState(true);
  // Printable columns at Font A. Nominally 48 on an 80mm roll, but measured 42 on the deployed
  // hardware — and a wrong value is not cosmetic, the printer wraps every overflowing row mid-word.
  const [cols, setCols] = useState(42);
  // Blank inches left for the doctor's clinical notes, as on the government OPD ticket.
  const [writing, setWriting] = useState(8);

  const load = async () => {
    setPrinters((await window.electronAPI?.getPrinters?.()) || []);
    try {
      const cs = await window.electronAPI?.getClientSettings?.();
      setSelected(cs?.defaultPrinter || "");
      setRawMode(cs?.thermalRaw !== false);
      setQrBeside(cs?.qrBeside !== false);
      setCols(cs?.paperCols || 42);
      setWriting(cs?.writingInches ?? 8);
    } catch { /* ignore */ }
  };
  useEffect(() => { load(); /* eslint-disable-next-line */ }, []);

  const choose = async (name) => {
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, defaultPrinter: name });
      setSelected(name);
      showGlobalToast({ severity: "success", summary: "Printer", detail: name ? `Receipts will print to "${name}".` : "Will ask each time (OS dialog).", life: 2500 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save printer choice.", life: 3000 });
    } finally { setBusy(false); }
  };

  const setRaw = async (on) => {
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, thermalRaw: on });
      setRawMode(on);
      showGlobalToast({
        severity: "success", summary: "Print mode",
        detail: on ? "Slips will print as raw ESC/POS (thermal)." : "Slips will print as a page (graphical driver).",
        life: 2500,
      });
    } catch {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save the print mode.", life: 3000 });
    } finally { setBusy(false); }
  };

  const setQr = async (on) => {
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, qrBeside: on });
      setQrBeside(on);
      showGlobalToast({
        severity: "success", summary: "Slip layout",
        detail: on ? "QR prints beside the patient details." : "QR prints below the patient details.",
        life: 2500,
      });
    } catch {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save the slip layout.", life: 3000 });
    } finally { setBusy(false); }
  };

  const setPaper = async (n) => {
    if (!n) return;
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, paperCols: n });
      setCols(n);
      showGlobalToast({ severity: "success", summary: "Paper width", detail: `Slips will be laid out for ${n} columns.`, life: 2500 });
    } catch {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save the paper width.", life: 3000 });
    } finally { setBusy(false); }
  };

  const setWritingArea = async (n) => {
    if (n == null) return;
    setBusy(true);
    try {
      const cs = (await window.electronAPI?.getClientSettings?.()) || {};
      await window.electronAPI?.saveClientSettings?.({ ...cs, writingInches: n });
      setWriting(n);
      showGlobalToast({
        severity: "success", summary: "Writing area",
        detail: n ? `${n}" left blank for the doctor's notes.` : "No writing area — slips print short.",
        life: 2500,
      });
    } catch {
      showGlobalToast({ severity: "error", summary: "Error", detail: "Could not save the writing area.", life: 3000 });
    } finally { setBusy(false); }
  };

  const list = printers || [];
  const hasPrinter = list.length > 0;
  const def = list.find((p) => p.isDefault);

  return (
    <div className="space-y-4">
      {/* Connection status */}
      <div className="rounded-lg p-4" style={{ background: hasPrinter ? "#ecfdf5" : "#fff7ed", border: `1px solid ${hasPrinter ? "#a7f3d0" : "#fed7aa"}` }}>
        <div className="flex items-center gap-3 flex-wrap">
          <span className="flex items-center justify-center h-11 w-11 rounded-full text-white shrink-0" style={{ background: hasPrinter ? "#16a34a" : "#f59e0b" }}>
            <i className="pi pi-print" />
          </span>
          <div className="min-w-0">
            <div className="font-semibold">{printers === null ? "Checking for printers…" : hasPrinter ? "Printer Connected" : "No Printer Detected"}</div>
            <div className="text-sm text-gray-500">
              {selected
                ? <>Printing to: <b>{selected}</b></>
                : hasPrinter
                  ? `No printer selected — the OS print dialog will ask each time${def ? ` (system default: ${def.displayName})` : ""}.`
                  : "Connect a printer (or install its driver), then Refresh."}
            </div>
          </div>
          <Button label="Refresh" icon="pi pi-refresh" outlined size="small" className="ml-auto" onClick={load} loading={busy} />
        </div>
      </div>

      {/* Printer list + selection */}
      {hasPrinter && (
        <DataTable value={list} size="small" stripedRows showGridlines emptyMessage="No printers">
          <Column header="Printer" body={(p) => (
            <div><div className="font-medium">{p.displayName}</div>{p.description ? <div className="text-xs text-gray-400">{p.description}</div> : null}</div>
          )} />
          <Column header="Default" body={(p) => (p.isDefault ? <Tag value="System default" severity="info" /> : "—")} />
          <Column header="Status" body={(p) => <Tag value={Number(p.status) === 0 ? "Ready" : "Check"} severity={Number(p.status) === 0 ? "success" : "warning"} />} style={{ width: "7rem" }} />
          <Column header="" body={(p) => (
            selected === p.name
              ? <Tag value="In use" severity="success" icon="pi pi-check" />
              : <Button label="Use this" icon="pi pi-check" size="small" outlined onClick={() => choose(p.name)} loading={busy} />
          )} style={{ width: "8rem" }} />
        </DataTable>
      )}

      {/* Print mode. Thermal receipt printers here run on Microsoft's "Generic / Text Only" driver
          (SEWOO's signed package will not install on Windows 10/11), and that driver discards every
          graphic and cannot cut. Raw ESC/POS bypasses it: the printer draws the QR itself and cuts on
          command. Turn it off only for a desk whose printer has a real graphical driver. */}
      <div className="rounded-lg border p-3 flex items-start gap-3" style={{ borderColor: rawMode ? "#bfdbfe" : "#e5e7eb", background: rawMode ? "#f0f9ff" : "#fff" }}>
        <InputSwitch checked={rawMode} onChange={(e) => setRaw(e.value)} disabled={busy} />
        <div className="min-w-0">
          <div className="font-semibold text-sm">Thermal receipt mode (raw ESC/POS)</div>
          <div className="text-xs text-gray-500">
            {rawMode
              ? "Slips are sent as printer commands — the printer draws the QR and cuts the paper. Use this for 80mm receipt printers."
              : "Slips are sent as a page, using the printer's own driver. Only works on a printer with a full graphical driver."}
          </div>
        </div>
      </div>

      {/* Paper width. Measured, not assumed: print a slip and count the characters in the widest row.
          Too wide and every long row wraps mid-word; too narrow and the slip wastes the roll. */}
      {rawMode && (
        <div className="rounded-lg border p-3 flex items-start gap-3" style={{ borderColor: "#e5e7eb" }}>
          <div className="min-w-0 flex-1">
            <div className="font-semibold text-sm">Paper width</div>
            <div className="text-xs text-gray-500 mb-2">
              Characters per line at the normal font. 80mm rolls are usually 48, but many print 42 — if rows
              wrap mid-word, pick the smaller one.
            </div>
            <SelectButton
              value={cols}
              onChange={(e) => setPaper(e.value)}
              disabled={busy}
              options={[{ label: "42 columns", value: 42 }, { label: "48 columns", value: 48 }]}
            />
          </div>
        </div>
      )}

      {/* Doctor's writing area — the blank half of the government OUT-DOOR PATIENT TICKET. Only on the
          OPD ticket and the emergency sheet; a laboratory receipt already carries its test list. */}
      {rawMode && (
        <div className="rounded-lg border p-3" style={{ borderColor: "#e5e7eb" }}>
          <div className="font-semibold text-sm">Doctor&apos;s writing area</div>
          <div className="text-xs text-gray-500 mb-2">
            Blank space left under the details on the OPD ticket and emergency sheet, for clinical findings and
            treatment. This is the single biggest use of paper on a slip — set it to None if your doctors write elsewhere.
          </div>
          <SelectButton
            value={writing}
            onChange={(e) => setWritingArea(e.value)}
            disabled={busy}
            options={[
              { label: "None", value: 0 },
              { label: "4\"", value: 4 },
              { label: "6\"", value: 6 },
              { label: "8\"", value: 8 },
            ]}
          />
        </div>
      )}

      {/* Slip layout. The two-column band is sent as a raster image (GS v 0) rather than as text plus a
          printer-drawn QR, because a printer-drawn QR always takes rows of its own. GS v 0 is the
          command used for logos and is widely supported — but if this printer ignores it, the band
          would come out blank, hence the escape hatch. */}
      {rawMode && (
        <div className="rounded-lg border p-3 flex items-start gap-3" style={{ borderColor: qrBeside ? "#bfdbfe" : "#e5e7eb", background: qrBeside ? "#f0f9ff" : "#fff" }}>
          <InputSwitch checked={qrBeside} onChange={(e) => setQr(e.value)} disabled={busy} />
          <div className="min-w-0">
            <div className="font-semibold text-sm">QR beside the patient details</div>
            <div className="text-xs text-gray-500">
              {qrBeside
                ? "Details on the left, QR on the right, printed as one image. If that block comes out blank or garbled, this printer cannot print images — turn this off."
                : "The QR prints centred below the details, drawn by the printer itself. Works on every receipt printer, but uses more paper."}
            </div>
          </div>
        </div>
      )}

      <div className="flex items-center justify-between flex-wrap gap-2">
        <span className="text-xs text-gray-400">A selected printer prints receipts/slips silently. Otherwise the OS dialog asks each time.</span>
        {selected ? <Button label="Ask every time (OS dialog)" icon="pi pi-times" text size="small" onClick={() => choose("")} loading={busy} /> : null}
      </div>
    </div>
  );
};
