import { useState, useEffect, useMemo, useContext } from "react";
import { Calendar } from "primereact/calendar";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { InputNumber } from "primereact/inputnumber";
import { InputTextarea } from "primereact/inputtextarea";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { useFeeReport } from "../hooks/useFeeReport";
import { useClosing } from "../hooks/useClosing";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const pkr = (n) =>
  new Intl.NumberFormat("en-PK", { style: "currency", currency: "PKR" }).format(Number(n) || 0);

const toISODate = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};

const fmtWhen = (iso) => {
  if (!iso) return "";
  try { return new Date(iso).toLocaleString(); } catch { return iso; }
};

// Trigger a client-side CSV download (Electron renderer supports blob downloads).
const downloadCsv = (filename, rows) => {
  const csv = rows.map((r) => r.map((c) => `"${`${c ?? ""}`.replace(/"/g, '""')}"`).join(",")).join("\n");
  const blob = new Blob([csv], { type: "text/csv;charset=utf-8;" });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
};

/**
 * Accountant daily cash closing. For a chosen day it lists each receptionist's system cash total;
 * the accountant enters the physical cash counted, sees the variance, and SAVES the closing (persisted
 * per day). Re-opening a saved day restores the counted figures and shows who closed it and when.
 */
export const Reconciliation = () => {
  const { getFeeReport, isLoading } = useFeeReport();
  const { getClosing, saveClosing, isSaving } = useClosing();
  const { showGlobalToast } = useContext(GlobalToastContext);

  const [date, setDate] = useState(new Date());
  const [report, setReport] = useState(null);
  const [counted, setCounted] = useState({}); // receptionist key -> counted cash
  const [notes, setNotes] = useState("");
  const [saved, setSaved] = useState(null);    // the persisted closing doc (or null)

  const load = async () => {
    const iso = toISODate(date || new Date());
    const [data, closing] = await Promise.all([getFeeReport(iso, iso), getClosing(iso)]);
    setReport(data);
    if (closing) {
      const map = {};
      (closing.lines || []).forEach((l) => { map[l.key] = l.countedCash; });
      setCounted(map);
      setNotes(closing.notes || "");
    } else {
      setCounted({});
      setNotes("");
    }
    setSaved(closing || null);
  };

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const rows = report?.byReceptionist || [];
  const t = report?.totals || { cash: 0, digital: 0, program: 0, revenue: 0, visits: 0 };

  const varianceOf = (r) => (Number(counted[r.key]) || 0) - (Number(r.cash) || 0);
  const totalCounted = rows.reduce((s, r) => s + (Number(counted[r.key]) || 0), 0);
  const totalVariance = totalCounted - (Number(t.cash) || 0);
  const balanced = Math.abs(totalVariance) < 0.5;

  // Dirty tracking → the Save button only lights up when there is something new to persist.
  const dirty = useMemo(() => {
    if (!saved) return rows.length > 0; // never saved: savable once there is data
    if ((saved.notes || "") !== (notes || "")) return true;
    const savedMap = {};
    (saved.lines || []).forEach((l) => { savedMap[l.key] = Number(l.countedCash) || 0; });
    // any row whose counted value differs from what was saved
    return rows.some((r) => (Number(counted[r.key]) || 0) !== (savedMap[r.key] || 0));
  }, [saved, notes, counted, rows]);

  const handleSave = async () => {
    const iso = toISODate(date || new Date());
    const payload = {
      date: iso,
      lines: rows.map((r) => ({
        key: r.key,
        name: r.name,
        visits: r.count,
        systemCash: Number(r.cash) || 0,
        countedCash: Number(counted[r.key]) || 0,
      })),
      digital: t.digital,
      program: t.program,
      visits: t.visits,
      notes,
    };
    try {
      const res = await saveClosing(payload);
      setSaved(res?.closing || null);
      showGlobalToast({ severity: "success", summary: "Closing saved", detail: res?.message || `Saved ${iso}`, life: 3000 });
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Save failed", detail: e?.response?.data?.message || "Could not save the closing", life: 3500 });
    }
  };

  const exportCsv = () => {
    const header = ["Receptionist", "Visits", "System Cash", "Counted Cash", "Variance", "Digital", "Health Card"];
    const body = rows.map((r) => [
      r.name, r.count, r.cash, Number(counted[r.key]) || 0, varianceOf(r), r.digital, r.program,
    ]);
    const totals = ["TOTAL", t.visits, t.cash, totalCounted, totalVariance, t.digital, t.program];
    downloadCsv(`daily-closing-${toISODate(date || new Date())}.csv`, [header, ...body, totals]);
  };

  const varianceBody = (r) => {
    const v = varianceOf(r);
    return <Tag value={pkr(v)} severity={Math.abs(v) < 0.5 ? "success" : v > 0 ? "warning" : "danger"} />;
  };

  // Status shown in the banner.
  const status = !saved
    ? { text: "Not closed yet — enter the counted cash and save.", icon: "pi pi-clock", cls: "hms-status--draft" }
    : dirty
      ? { text: "Unsaved changes — save again to update this day's closing.", icon: "pi pi-exclamation-circle", cls: "hms-status--dirty" }
      : { text: `Closed by ${saved.savedBy?.name || "—"} · ${fmtWhen(saved.updatedAt || saved.savedAt)}`, icon: "pi pi-check-circle", cls: "hms-status--saved" };

  return (
    <div className="space-y-4">
      {/* Action bar */}
      <div className="card p-3 flex flex-wrap items-end gap-3">
        <div className="flex flex-col gap-1">
          <label className="text-sm font-medium">Day</label>
          <Calendar value={date} onChange={(e) => setDate(e.value)} dateFormat="dd M yy" showButtonBar maxDate={new Date()} />
        </div>
        <Button label="Load" icon="pi pi-search" severity="secondary" outlined onClick={load} loading={isLoading} />
        <div className="ml-auto flex items-end gap-2">
          <Button label="Export CSV" icon="pi pi-download" severity="secondary" text onClick={exportCsv} disabled={!rows.length} />
          <Button
            label={saved ? (dirty ? "Update Closing" : "Saved") : "Save Closing"}
            icon={saved && !dirty ? "pi pi-check" : "pi pi-save"}
            onClick={handleSave}
            loading={isSaving}
            disabled={!rows.length || (!!saved && !dirty)}
          />
        </div>
      </div>

      {/* Status banner */}
      <div className={`hms-status ${status.cls}`}>
        <i className={status.icon} />
        <span>{status.text}</span>
        <span className="ml-auto font-semibold">
          {balanced ? "Balanced" : `Variance ${pkr(totalVariance)}`}
        </span>
      </div>

      {/* Totals */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="card p-3"><div className="text-sm text-gray-500">System Cash</div><div className="text-xl font-bold">{pkr(t.cash)}</div></div>
        <div className="card p-3"><div className="text-sm text-gray-500">Counted Cash</div><div className="text-xl font-bold">{pkr(totalCounted)}</div></div>
        <div className="card p-3"><div className="text-sm text-gray-500">Variance</div><div className={`text-xl font-bold ${balanced ? "text-green-600" : "text-red-600"}`}>{pkr(totalVariance)}</div></div>
        <div className="card p-3"><div className="text-sm text-gray-500">Digital / Health Card</div><div className="text-xl font-bold">{pkr(t.digital)} / {pkr(t.program)}</div></div>
      </div>

      {/* Cash by receptionist */}
      <div className="card p-3">
        <h3 className="font-semibold mb-2">Cash by Receptionist</h3>
        <DataTable value={rows} size="small" showGridlines emptyMessage="No collections for this day">
          <Column field="name" header="Receptionist" />
          <Column field="count" header="Visits" />
          <Column header="System Cash" body={(r) => pkr(r.cash)} />
          <Column
            header="Counted Cash"
            body={(r) => (
              <InputNumber
                value={counted[r.key] ?? null}
                onValueChange={(e) => setCounted((prev) => ({ ...prev, [r.key]: e.value ?? 0 }))}
                mode="currency"
                currency="PKR"
                currencyDisplay="code"
                locale="en-PK" minFractionDigits={0} maxFractionDigits={0}
                inputStyle={{ width: "9rem" }}
                placeholder="Enter counted"
              />
            )}
          />
          <Column header="Variance" body={varianceBody} />
          <Column header="Digital" body={(r) => pkr(r.digital)} />
          <Column header="Health Card" body={(r) => pkr(r.program)} />
        </DataTable>
      </div>

      {/* Notes */}
      <div className="card p-3">
        <label className="text-sm font-medium">Notes (optional)</label>
        <InputTextarea
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          rows={2}
          autoResize
          className="w-full mt-1"
          placeholder="e.g. Rs 200 short from Reception One — to be recovered tomorrow."
        />
      </div>
    </div>
  );
};
