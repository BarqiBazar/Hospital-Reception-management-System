import { useState, useEffect, useMemo, useCallback } from "react";
import { Chart } from "primereact/chart";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Tag } from "primereact/tag";
import { Button } from "primereact/button";
import { Calendar } from "primereact/calendar";
import { feeCollectionApi } from "@/features/feecollection/api/feeCollectionApi";
import { useLedger } from "@/features/reports/hooks/useLedger";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { pkr, Tile, SectionHeader, PALETTE } from "./dashboardKit";
import { BrandedLoader } from "@/components";

const DESK_LABEL = { general: "General OPD", emergency: "Emergency", specialist: "Specialist", laboratory: "Laboratory" };
const DESK_TONE = { general: "info", emergency: "danger", specialist: "warning", laboratory: "success" };

// Local YYYY-MM-DD — must match how the server buckets a day (the hospital PC's local day).
const ymd = (d) => {
  const p = (n) => `${n}`.padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
const startOfToday = () => { const d = new Date(); d.setHours(0, 0, 0, 0); return d; };
const addDays = (d, n) => { const c = new Date(d); c.setDate(c.getDate() + n); return c; };
const sameDay = (a, b) => ymd(a) === ymd(b);

/**
 * Reception — My Day.
 *
 * One receptionist's OWN work for ONE day: what they registered, and the cash position that follows
 * from it — collected, handed over at closing, and what is still in their drawer. The server scopes
 * every read here to the signed-in user, so nothing another desk did is ever shown.
 *
 * Both reads are day-scoped on the server (`transactions?date=` and the rollup-backed ledger daybook),
 * so picking a date costs two small indexed queries — it used to pull the last 1000 transactions and
 * throw away everything that wasn't today in the browser.
 */
export const ReceptionAnalytics = () => {
  const { getDaybook } = useLedger();
  const [date, setDate] = useState(startOfToday);
  const [rows, setRows] = useState([]);
  const [day, setDay] = useState(null);   // the daybook row for this date (cash position)
  const [opening, setOpening] = useState(0); // balance carried in from earlier days
  const [loading, setLoading] = useState(true);

  const key = ymd(date);
  const isToday = sameDay(date, new Date());

  const load = useCallback(async () => {
    setLoading(true);
    try {
      // The transactions index keys on the UTC date of createdAt, while the ledger buckets by LOCAL
      // day — in UTC+5 those are different windows. Ask for the day either side and keep the rows whose
      // LOCAL date matches, so the list below always agrees with the cash figures above. That is three
      // days of one receptionist's own rows, so it stays a small read.
      const [txn, book] = await Promise.all([
        // category "" = every desk this user worked, not just one
        feeCollectionApi.getByRange(ymd(addDays(date, -1)), ymd(addDays(date, 1)), ""),
        getDaybook({ startDate: key, endDate: key }),
      ]);
      setRows((txn?.transactions || []).filter((t) => t.createdAt && ymd(new Date(t.createdAt)) === key));
      setDay((book?.rows || [])[0] || null);
      setOpening(Number(book?.opening) || 0);
    } catch (e) {
      console.error("My Day load failed:", e);
      setRows([]); setDay(null); setOpening(0);
    } finally {
      setLoading(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  useEffect(() => { load(); }, [load]);
  // Another desk can't change this user's day, but their own registrations and the accountant's
  // closing both can.
  useLiveRefresh(["transactions", "closings", "ledger"], () => load());

  const stats = useMemo(() => {
    const live = rows.filter((t) => (t.status || "") !== "delete" && (t.status || "") !== "void");
    const byDesk = {};
    let billed = 0;
    for (const t of live) {
      const c = t.category?.code || "general";
      byDesk[c] = (byDesk[c] || 0) + 1;
      billed += Number(t.grandTotal) || 0;
    }
    return { live, byDesk, billed, count: live.length };
  }, [rows]);

  // Cash position for the day. `collected`/`handedOver` come from the ledger daybook: collected is the
  // CASH taken at the desk, handedOver is what the accountant counted in at closing.
  const collected = Number(day?.collected) || 0;
  const handedOver = Number(day?.handedOver) || 0;
  const remaining = Math.max(0, collected - handedOver);
  const closed = !!day && handedOver > 0;
  const closingBalance = day ? Number(day.closing) || 0 : opening;

  const deskKeys = Object.keys(stats.byDesk);
  const deskData = {
    labels: deskKeys.map((k) => DESK_LABEL[k] || k),
    datasets: [{ data: deskKeys.map((k) => stats.byDesk[k]), backgroundColor: PALETTE, borderWidth: 0 }],
  };
  const hours = Array.from({ length: 12 }, (_, i) => i + 8); // 08:00 – 19:00
  const byHour = hours.map((h) => stats.live.filter((t) => new Date(t.createdAt).getHours() === h).length);
  const hourData = { labels: hours.map((h) => `${h}`), datasets: [{ label: "Registrations", data: byHour, backgroundColor: "#2563eb", borderRadius: 4 }] };
  const barOpts = { plugins: { legend: { display: false } }, scales: { y: { beginAtZero: true, ticks: { precision: 0 } } }, maintainAspectRatio: false };
  const doughnutOpts = { plugins: { legend: { position: "bottom" } }, maintainAspectRatio: false };

  const dayLabel = isToday
    ? "Today"
    : sameDay(date, addDays(new Date(), -1))
      ? "Yesterday"
      : new Intl.DateTimeFormat("en-PK", { weekday: "long", day: "numeric", month: "long", year: "numeric" }).format(date);

  return (
    <div className="w-full space-y-4">
      {/* ===== Header + the day filter ===== */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-2xl font-bold leading-tight">My Day</h2>
          <p className="text-sm text-gray-500">Your registrations and cash position — only yours.</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button icon="pi pi-chevron-left" text rounded aria-label="Previous day"
            onClick={() => setDate((d) => addDays(d, -1))} />
          <Calendar value={date} onChange={(e) => e.value && setDate(e.value)} dateFormat="dd M yy"
            maxDate={new Date()} showIcon readOnlyInput className="w-48" />
          <Button icon="pi pi-chevron-right" text rounded aria-label="Next day" disabled={isToday}
            onClick={() => setDate((d) => addDays(d, 1))} />
          <Button label="Today" size="small" outlined disabled={isToday} onClick={() => setDate(startOfToday())} />
          <Button icon="pi pi-refresh" size="small" text onClick={load} tooltip="Refresh" tooltipOptions={{ position: "bottom" }} />
        </div>
      </div>

      {loading ? (
        <div className="card p-6"><BrandedLoader label="Loading your day…" /></div>
      ) : (
        <>
          {/* ===== Cash position — collected, handed over, what is still in the drawer ===== */}
          <div className="card p-4">
            <SectionHeader icon="pi pi-wallet" title={`Cash position — ${dayLabel}`}
              hint={closed ? "Closing recorded by the accountant" : "Day not closed yet"} />
            <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
              <Tile label="Cash collected" value={pkr(collected)} tone="#2563eb" icon="pi pi-money-bill"
                hint="physical cash taken at your desk" />
              <Tile label="Handed over" value={pkr(handedOver)} tone="#16a34a" icon="pi pi-check-circle"
                hint={closed ? "counted in at closing" : "nothing handed over yet"} />
              <Tile label="Remaining to hand over" value={pkr(remaining)} tone={remaining > 0 ? "#d97706" : "#16a34a"}
                icon="pi pi-inbox" hint={remaining > 0 ? "still with you" : "drawer is clear"} />
              <Tile
                label={closingBalance > 0.5 ? "You owe the hospital" : closingBalance < -0.5 ? "Hospital owes you" : "Running balance"}
                value={pkr(Math.abs(closingBalance))}
                tone={closingBalance > 0.5 ? "#dc2626" : closingBalance < -0.5 ? "#0891b2" : "#16a34a"}
                icon="pi pi-book"
                hint={Math.abs(closingBalance) < 0.5 ? "all clear" : `carried forward: ${pkr(opening)}`} />
            </div>
            {day && Math.abs(Number(day.variance) || 0) >= 0.5 && (
              <div className="mt-3 flex items-start gap-2 rounded-lg border p-2.5 text-sm"
                style={Number(day.variance) < 0
                  ? { borderColor: "#fca5a5", background: "#fef2f2", color: "#b91c1c" }
                  : { borderColor: "#a7f3d0", background: "#ecfdf5", color: "#047857" }}>
                <i className={`pi ${Number(day.variance) < 0 ? "pi-exclamation-triangle" : "pi-info-circle"}`} style={{ marginTop: 2 }} />
                <span>
                  {Number(day.variance) < 0
                    ? `Short by ${pkr(Math.abs(day.variance))} at closing.`
                    : `Excess of ${pkr(day.variance)} recorded at closing.`}
                  {day.settlement > 0.5 ? ` ${pkr(day.settlement)} settled.` : ""}
                </span>
              </div>
            )}
          </div>

          {/* ===== Activity ===== */}
          <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
            <Tile label="Registrations" value={stats.count} tone="#2563eb" icon="pi pi-id-card" />
            <Tile label="Amount billed" value={pkr(stats.billed)} tone="#16a34a" icon="pi pi-receipt"
              hint="all payment methods" />
            <Tile label="Emergency (free)" value={stats.byDesk.emergency || 0} tone="#b4413c" icon="pi pi-bolt" />
            <Tile label="Specialist" value={stats.byDesk.specialist || 0} tone="#a855f7" icon="pi pi-user-plus" />
          </div>

          <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
            <div className="card p-4 flex flex-col">
              <SectionHeader icon="pi pi-chart-pie" title="By desk" />
              <div style={{ height: 260 }}>
                {stats.count
                  ? <Chart type="doughnut" data={deskData} options={doughnutOpts} style={{ height: "100%" }} />
                  : <div className="w-full h-full flex items-center justify-center text-gray-400 text-sm">No registrations on this day.</div>}
              </div>
            </div>
            <div className="card p-4 flex flex-col">
              <SectionHeader icon="pi pi-chart-bar" title="By hour" />
              <div style={{ height: 260 }}><Chart type="bar" data={hourData} options={barOpts} style={{ height: "100%" }} /></div>
            </div>
          </div>

          <div className="card p-4">
            <SectionHeader icon="pi pi-list" title={`Registrations — ${dayLabel} (${stats.count})`} />
            <DataTable value={stats.live} size="small" stripedRows rowHover paginator rows={10}
              rowsPerPageOptions={[10, 25, 50]} emptyMessage="No registrations on this day.">
              <Column field="tokenNumber" header="Serial" style={{ width: "6rem" }} />
              <Column header="Patient" body={(r) => (
                <span>{r.patient_name || "—"}{r.patient_ref ? <span className="text-gray-400"> · {r.patient_ref}</span> : null}</span>
              )} />
              <Column header="Desk" body={(r) => (
                <Tag value={DESK_LABEL[r.category?.code] || r.category?.code || "—"} severity={DESK_TONE[r.category?.code] || "info"} />
              )} />
              <Column header="Method" style={{ width: "8rem" }}
                body={(r) => <span className="text-gray-500 capitalize">{(r.paymentMethod || "cash").replace("_", " ")}</span>} />
              <Column header="Amount" style={{ width: "9rem" }}
                body={(r) => (Number(r.grandTotal) > 0 ? pkr(r.grandTotal) : "Free")} />
              <Column header="Time" style={{ width: "7rem" }}
                body={(r) => (r.createdAt ? new Date(r.createdAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "")} />
            </DataTable>
          </div>
        </>
      )}
    </div>
  );
};
