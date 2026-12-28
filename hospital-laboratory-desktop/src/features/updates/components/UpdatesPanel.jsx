import { useCallback, useEffect, useRef, useState } from "react";
import { Button } from "primereact/button";
import { Checkbox } from "primereact/checkbox";
import { ProgressBar } from "primereact/progressbar";
import { Tag } from "primereact/tag";
import { getAuthData } from "@/utils/auth/authStore";
import { DESK_KINDS, seenKinds, sizeText, stationSteps } from "../utils/updateHelpers";

const EVERY_MS = 2000;

/** System Administration → Updates, on the server PC: check, download, install on the server, then allow the desks. */
export const UpdatesPanel = () => {
  const [status, setStatus] = useState(null);
  const [kinds, setKinds] = useState(null);           // null until the app says which desks it has seen
  const [pending, setPending] = useState(false);
  const live = useRef(true);

  const call = useCallback(async (action, extra = {}) => {
    const auth = await getAuthData();
    const answer = await window.electronAPI.stationUpdates(action, { token: auth?.token || "", ...extra });
    if (live.current) setStatus(answer);
    return answer;
  }, []);

  useEffect(() => {
    live.current = true;
    const read = () => call("status").catch(() => {});
    read();
    const id = setInterval(read, EVERY_MS);
    return () => { live.current = false; clearInterval(id); };
  }, [call]);

  const chosen = kinds || seenKinds(status?.deskKinds);
  const steps = stationSteps(status);
  const run = async (action) => {
    setPending(true);
    try { await call(action, { deskKinds: chosen }); } catch { /* the next status shows the problem */ }
    finally { setPending(false); }
  };

  const install = () => {
    if (!window.confirm(`Install version ${status.downloaded} on this server?\n\nEvery desk gets a one minute warning. The system then closes and opens again, and desks cannot work for a few minutes.`)) return;
    run("install");
  };

  const toggle = (key) => setKinds(chosen.includes(key) ? chosen.filter((k) => k !== key) : [...chosen, key]);

  if (!status) return <div className="text-sm text-gray-500">Reading the update status…</div>;
  const { offer, progress, install: step } = status;
  const percent = progress?.total ? Math.floor((progress.done / progress.total) * 100) : 0;

  return (
    <div className="space-y-5" data-testid="updates-panel">
      <div className="flex flex-wrap items-center gap-3">
        <div className="text-sm">This server runs version <strong>{status.current}</strong></div>
        {status.allowed && <Tag severity="success" value="Desks may update to this version" />}
      </div>

      {status.problem && <div className="rounded-lg p-3 text-sm" style={{ background: "#fffbeb", color: "#92400e" }}>{status.problem}</div>}
      {status.message && <div className="rounded-lg p-3 text-sm" role="alert" style={{ background: "#fef2f2", color: "#991b1b" }}>{status.message}</div>}

      <section>
        <h3 className="font-semibold mb-2">1. Check and download</h3>
        <p className="text-sm text-gray-500 mb-2">Tick the kinds of reception and laboratory computers you have. Computers that have already asked for updates are ticked.</p>
        <div className="flex flex-wrap gap-4 mb-3">
          {DESK_KINDS.map((k) => (
            <label key={k.key} className="flex items-center gap-2 text-sm">
              <Checkbox checked={chosen.includes(k.key)} onChange={() => toggle(k.key)} />{k.label}
            </label>
          ))}
        </div>
        <div className="flex flex-wrap gap-2">
          <Button label="Check for update" icon="pi pi-search" disabled={!steps.check || pending} loading={status.working === "check"} onClick={() => run("check")} />
          <Button label="Download" icon="pi pi-download" outlined disabled={!steps.download || pending} loading={status.working === "download"} onClick={() => run("download")} />
        </div>
        {offer && !offer.available && <div className="text-sm mt-2 text-gray-600">There is no newer version.</div>}
        {offer?.available && (
          <div className="text-sm mt-2">
            {offer.newer ? <>Version <strong>{offer.version}</strong> is available</> : <>Desk files for version <strong>{offer.version}</strong> can be downloaded</>}
            {" "}({sizeText(offer.bytes)}){offer.downloaded ? ". Downloaded." : "."}
          </div>
        )}
        {progress && (
          <div className="mt-2" style={{ maxWidth: "28rem" }}>
            <ProgressBar value={percent} />
            <div className="text-xs text-gray-500 mt-1">{sizeText(progress.done)} of {sizeText(progress.total)}</div>
          </div>
        )}
      </section>

      <section className="border-t pt-4">
        <h3 className="font-semibold mb-2">2. Install on this server</h3>
        <p className="text-sm text-gray-500 mb-2">A copy of the data is saved before the new version opens it. Choose a quiet time.</p>
        <Button label={steps.install ? `Install version ${status.downloaded}` : "Install"} icon="pi pi-play" severity="warning"
          disabled={!steps.install || pending} loading={status.working === "install"} onClick={install} />
        {status.working === "install" && (
          <div className="text-sm mt-2" style={{ color: "#92400e" }}>
            {step?.phase === "ready" || step?.phase === "installing" ? "Desks have been warned. The system closes in about a minute." : "Preparing…"}
          </div>
        )}
      </section>

      <section className="border-t pt-4">
        <h3 className="font-semibold mb-2">3. Update the desks</h3>
        <p className="text-sm text-gray-500 mb-2">After the server is updated, allow the desks. Each one downloads from this PC and updates from its sign-in screen.</p>
        <div className="flex flex-wrap gap-2">
          <Button label="Allow desks" icon="pi pi-check" disabled={!steps.allow || pending} onClick={() => run("allow-desks")} />
          <Button label="Stop desk updates" icon="pi pi-ban" severity="secondary" outlined disabled={!steps.stop || pending} onClick={() => run("stop-desks")} />
        </div>
      </section>
    </div>
  );
};
