import { useState, useEffect, useMemo, useContext, useRef } from "react";
import { Dropdown } from "primereact/dropdown";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { useQueue } from "../hooks/useQueue";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const STATUS_TAG = {
  waiting: { sev: "warning", label: "Waiting" },
  serving: { sev: "info", label: "Serving" },
  done: { sev: "success", label: "Done" },
  skipped: { sev: "danger", label: "Skipped" },
};
const todayISO = () => new Date().toISOString().slice(0, 10);

/**
 * OPD Patient Queue board. Shows today's OPD visits (by token) for a selected department, a big
 * "Now serving" panel, and Call / Done / Skip actions. Auto-refreshes so every desk stays in sync.
 */
export const QueueBoard = () => {
  const { getQueue, setStatus } = useQueue();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState(null);
  const [opd, setOpd] = useState("");        // "" = pick the first OPD that has patients
  const [busyId, setBusyId] = useState(null);
  const timer = useRef(null);

  const load = async () => {
    const d = await getQueue(todayISO(), "");
    setData(d);
    // Default to the first OPD that has visits today.
    if (!opd && d?.opds?.length) setOpd(d.opds[0].opd.id);
  };

  useEffect(() => {
    load();
    timer.current = setInterval(load, 30000); // safety-net poll; SSE below drives instant updates
    return () => clearInterval(timer.current);
    // eslint-disable-next-line
  }, []);

  // Instant live updates: refresh the moment any desk records a fee or changes a queue status.
  useLiveRefresh(["queue", "transactions"], load);

  const opdOptions = useMemo(
    () => (data?.opds || []).map((o) => ({ label: `${o.opd.name} (${o.waiting} waiting)`, value: o.opd.id })),
    [data]
  );

  const items = useMemo(
    () => (data?.items || []).filter((t) => t.opd?.id === opd),
    [data, opd]
  );
  const summary = (data?.opds || []).find((o) => o.opd.id === opd);
  const nowServing = summary?.nowServing ?? null;
  const nextWaiting = items.find((t) => (t.queueStatus || "waiting") === "waiting");

  const act = async (id, status) => {
    setBusyId(id);
    try {
      await setStatus(id, status);
      await load();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Failed", detail: e?.response?.data?.message || "Could not update the queue." });
    } finally { setBusyId(null); }
  };

  const callNext = () => { if (nextWaiting) act(nextWaiting._id, "serving"); };

  const tokenBody = (r) => <span className="font-bold text-lg">{r.tokenNumber}</span>;
  const statusBody = (r) => {
    const s = STATUS_TAG[r.queueStatus || "waiting"] || STATUS_TAG.waiting;
    return <Tag severity={s.sev} value={s.label} />;
  };
  const actionBody = (r) => {
    const st = r.queueStatus || "waiting";
    return (
      <div className="flex gap-1">
        {st === "waiting" && <Button label="Call" icon="pi pi-megaphone" size="small" loading={busyId === r._id} onClick={() => act(r._id, "serving")} />}
        {st === "serving" && <Button label="Done" icon="pi pi-check" size="small" severity="success" loading={busyId === r._id} onClick={() => act(r._id, "done")} />}
        {(st === "waiting" || st === "serving") && <Button icon="pi pi-forward" size="small" severity="secondary" outlined tooltip="Skip" loading={busyId === r._id} onClick={() => act(r._id, "skipped")} />}
      </div>
    );
  };

  return (
    <div className="w-full space-y-4">
      <div className="card p-3 flex flex-wrap items-center gap-3">
        <div className="flex items-center gap-2">
          <i className="pi pi-users" style={{ color: "#2563eb", fontSize: "1.2rem" }} />
          <span className="text-xl font-bold">OPD Patient Queue</span>
          <span className="text-sm text-gray-400">· {new Date().toLocaleDateString()}</span>
        </div>
        <div className="ml-auto flex items-center gap-2">
          <Dropdown value={opd} options={opdOptions} onChange={(e) => setOpd(e.value)} placeholder="Select OPD" style={{ minWidth: "16rem" }} />
          <Button icon="pi pi-refresh" text onClick={load} tooltip="Refresh" />
        </div>
      </div>

      {!data ? (
        <div className="card p-6 text-center text-gray-400">Loading queue…</div>
      ) : !opdOptions.length ? (
        <div className="card p-8 text-center text-gray-400">
          <i className="pi pi-inbox" style={{ fontSize: "2rem" }} /><div className="mt-2">No OPD patients in the queue today.</div>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-1 md:grid-cols-4 gap-3">
            <div className="card p-4 flex flex-col items-center justify-center md:col-span-2" style={{ background: "linear-gradient(135deg,#2563eb,#1e40af)", color: "#fff" }}>
              <div className="text-xs uppercase tracking-wider opacity-80">Now serving</div>
              <div className="font-extrabold" style={{ fontSize: "3.5rem", lineHeight: 1 }}>{nowServing ?? "—"}</div>
              <div className="text-sm opacity-90">{summary?.opd?.name}</div>
            </div>
            <div className="card p-4 flex flex-col items-center justify-center">
              <div className="text-xs text-gray-500">Waiting</div>
              <div className="text-3xl font-bold" style={{ color: "#f59e0b" }}>{summary?.waiting ?? 0}</div>
            </div>
            <div className="card p-4 flex flex-col items-center justify-center gap-2">
              <div className="text-xs text-gray-500">Next token</div>
              <div className="text-3xl font-bold">{nextWaiting?.tokenNumber ?? "—"}</div>
              <Button label="Call next" icon="pi pi-megaphone" disabled={!nextWaiting} onClick={callNext} className="w-full" />
            </div>
          </div>

          <div className="card p-4">
            <DataTable value={items} size="small" stripedRows paginator rows={12} emptyMessage="No patients for this OPD today.">
              <Column header="Token" body={tokenBody} style={{ width: "6rem" }} />
              <Column header="Patient" body={(r) => r.patient_name || "Walk-in"} />
              <Column header="Patient ID" body={(r) => r.patient_ref || "—"} />
              <Column header="Doctor" body={(r) => r.doctor?.name || "—"} />
              <Column header="Status" body={statusBody} style={{ width: "8rem" }} />
              <Column header="Action" body={actionBody} style={{ width: "12rem" }} />
            </DataTable>
          </div>
        </>
      )}
    </div>
  );
};
