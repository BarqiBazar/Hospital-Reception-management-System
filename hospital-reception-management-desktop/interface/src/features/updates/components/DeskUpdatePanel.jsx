import { Button } from "primereact/button";

/** What a desk tells the person about versions and updates. Shown on the sign-in screen and over a blocked desk. */
export const DeskUpdatePanel = ({ desk }) => {
  const { update, problem, install } = desk;
  const phase = update?.phase;
  const ready = phase === "ready" || phase === "installing";
  if (!problem && !ready && phase !== "downloading") return null;

  return (
    <div className="rounded-lg p-3 text-left" data-testid="desk-update"
      style={problem ? { background: "#fef2f2", border: "1px solid #fca5a5" } : { background: "#eff6ff", border: "1px solid #bfdbfe" }}>
      {problem && (
        <div className="text-sm font-semibold" style={{ color: "#991b1b" }}>
          <i className="pi pi-exclamation-triangle mr-2" />{problem}
        </div>
      )}
      {phase === "downloading" && (
        <div className="text-sm mt-1" style={{ color: "#1d4ed8" }}>
          <i className="pi pi-spin pi-spinner mr-2" />Downloading version {update.version} from the server: {update.percent}%
        </div>
      )}
      {ready && (
        <div className="mt-1">
          <div className="text-sm font-semibold" style={{ color: "#1e3a8a" }}>Version {update.version} is ready.</div>
          <div className="text-xs" style={{ color: "#475569" }}>The app will close and open again. Do not switch the computer off.</div>
          {update.message && <div className="text-xs mt-1" style={{ color: "#b91c1c" }}>{update.message}</div>}
          <Button type="button" className="mt-2" size="small" icon="pi pi-download" label="Update now"
            loading={phase === "installing"} onClick={install} />
        </div>
      )}
      {problem && !ready && phase !== "downloading" && (
        <div className="text-xs mt-1" style={{ color: "#7f1d1d" }}>Ask the administrator to allow the update on the server PC.</div>
      )}
    </div>
  );
};
