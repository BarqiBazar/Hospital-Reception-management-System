import { useState, useEffect, useContext } from "react";
import { DataTable } from "primereact/datatable";
import { Column } from "primereact/column";
import { Button } from "primereact/button";
import { Tag } from "primereact/tag";
import { useSystem } from "../hooks/useSystem";
import { GlobalToastContext } from "@/providers/GlobalToastProvider";

const Tile = ({ label, value, tone }) => (
  <div className="rounded-lg p-3" style={{ background: "#f8fafc", borderLeft: `4px solid ${tone}` }}>
    <div className="text-xs text-gray-500">{label}</div>
    <div className="text-xl font-bold">{value}</div>
  </div>
);

const ROLE_LABEL = { superadmin: "Super Admin", admin: "Medical Supt.", accountant: "Accountant", receptionist: "Receptionist", staff: "Staff" };
const fmtTime = (t) => (t ? new Date(t).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "—");
const fmtDateTime = (t) => (t ? new Date(t).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "—");

/**
 * LAN device monitor + access control (Super Admin). Shows the server IP, every device that has
 * contacted the server, whether each is online / logged in, and lets the admin restrict/allow a device.
 */
export const DevicesPanel = () => {
  const { getDevices, blockDevice, unblockDevice } = useSystem();
  const { showGlobalToast } = useContext(GlobalToastContext);
  const [data, setData] = useState(null);

  const load = async () => setData(await getDevices());

  useEffect(() => {
    load();
    const t = setInterval(load, 10000); // live refresh every 10s
    return () => clearInterval(t);
    // eslint-disable-next-line
  }, []);

  const c = data?.counts || {};

  // The server host (its own LAN IPs + loopback) can never be restricted — blocking it would lock
  // every desk out. Mark those rows so the UI shows it as protected instead of offering "Restrict".
  const serverIps = new Set([...(data?.serverIps || []), "127.0.0.1", "::1"]);
  const isServerDevice = (d) => serverIps.has(d.ip);

  const act = async (fn, ip, okMsg) => {
    try {
      await fn(ip);
      showGlobalToast({ severity: "success", summary: "Done", detail: okMsg, life: 3000 });
      load();
    } catch (e) {
      showGlobalToast({ severity: "error", summary: "Error", detail: e?.response?.data?.message || "Action failed", life: 3500 });
    }
  };

  const statusBody = (d) => (
    <div className="flex gap-1 flex-wrap">
      {isServerDevice(d) ? <Tag value="This server" icon="pi pi-server" severity="info" /> : null}
      <Tag value={d.online ? "Online" : "Offline"} severity={d.online ? "success" : "secondary"} />
      {d.loggedIn
        ? <Tag value={d.loggedInCount > 1 ? `${d.loggedInCount} logged in` : "Logged in"} severity="info" />
        : <Tag value="Not logged in" severity="warning" />}
      {d.blocked ? <Tag value="Restricted" severity="danger" /> : null}
    </div>
  );

  // A device (IP) can carry several user sessions — a reception client and the server app on one machine,
  // or multiple desks behind a NAT. List every user seen on the device with their role, when they first
  // connected, and their last activity. Green dot = an active session.
  const userBody = (d) => {
    const users = d.users?.length ? d.users : (d.user ? [{ user: d.user, loggedIn: d.loggedIn }] : []);
    if (!users.length) return <span className="text-gray-400">—</span>;
    return (
      <div className="flex flex-col gap-2">
        {users.map((u) => (
          <div key={u.user} className="flex items-start gap-2" title={u.loggedIn ? "Active session" : "Idle / signed out"}>
            <span className="inline-block rounded-full shrink-0 mt-1.5" style={{ width: 8, height: 8, background: u.loggedIn ? "#16a34a" : "#cbd5e1" }} />
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <span className={u.loggedIn ? "font-medium" : "text-gray-500"}>{u.user}</span>
                {u.role ? <Tag value={ROLE_LABEL[u.role] || u.role} severity="info" style={{ fontSize: "0.65rem", padding: "0 6px" }} /> : null}
                {u.online !== undefined ? <Tag value={u.online ? "Online" : "Offline"} severity={u.online ? "success" : "secondary"} style={{ fontSize: "0.65rem", padding: "0 6px" }} /> : null}
                {!u.loggedIn ? <span className="text-xs text-gray-400">idle</span> : null}
              </div>
              <div className="text-xs text-gray-400 mt-0.5">
                {u.firstSeen ? <>connected {fmtTime(u.firstSeen)}</> : null}
                {u.lastAuth ? <> · active {fmtTime(u.lastAuth)}</> : null}
                {typeof u.requests === "number" ? <> · {u.requests} req</> : null}
              </div>
            </div>
          </div>
        ))}
      </div>
    );
  };

  const connectedBody = (d) =>
    d.firstSeen
      ? <span title={new Date(d.firstSeen).toLocaleString()}>{fmtDateTime(d.firstSeen)}</span>
      : "—";

  const actionBody = (d) => {
    // Server host: protected, no restrict action.
    if (isServerDevice(d)) {
      return (
        <span className="inline-flex items-center gap-1 text-xs text-gray-400">
          <i className="pi pi-shield" /> Protected
        </span>
      );
    }
    return d.blocked ? (
      <Button label="Allow" icon="pi pi-check" size="small" severity="success" outlined
        onClick={() => act(unblockDevice, d.ip, `Device ${d.ip} allowed`)} />
    ) : (
      <Button label="Restrict" icon="pi pi-ban" size="small" severity="danger" outlined
        onClick={() => act(blockDevice, d.ip, `Device ${d.ip} restricted`)} />
    );
  };

  return (
    <div className="space-y-4">
      <div className="rounded-lg p-4" style={{ background: "#eff6ff", border: "1px solid #dbeafe" }}>
        <h3 className="font-semibold mb-1 flex items-center gap-2"><i className="pi pi-server" style={{ color: "#2563eb" }} />This Server</h3>
        <div className="text-sm">
          Reception desks connect to:{" "}
          <strong>
            {data?.serverIps?.length
              ? data.serverIps.map((ip) => `http://${ip}:${data.serverPort}`).join("  •  ")
              : "—"}
          </strong>
        </div>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <Tile label="Devices seen" value={c.total ?? 0} tone="#2563eb" />
        <Tile label="Online now" value={c.online ?? 0} tone="#16a34a" />
        <Tile label="Logged in" value={c.loggedIn ?? 0} tone="#06b6d4" />
        <Tile label="Restricted" value={c.blocked ?? 0} tone="#ef4444" />
      </div>

      <div>
        <div className="flex justify-between items-center mb-2">
          <h3 className="font-semibold flex items-center gap-2"><i className="pi pi-desktop" style={{ color: "#2563eb" }} />Connected Devices</h3>
          <Button label="Refresh" icon="pi pi-refresh" size="small" text onClick={load} />
        </div>
        <DataTable value={data?.devices || []} size="small" showGridlines paginator rows={10}
          emptyMessage="No devices have contacted the server yet.">
          <Column field="ip" header="Device IP" />
          <Column header="Users" body={userBody} />
          <Column header="Status" body={statusBody} />
          <Column field="requests" header="Requests" />
          <Column header="Connected" body={connectedBody} />
          <Column header="Last seen" body={(d) => (d.lastSeen ? fmtTime(d.lastSeen) : "—")} />
          <Column header="Access" body={actionBody} />
        </DataTable>
        <p className="text-xs text-gray-400 mt-2">
          "Restrict" blocks a device's IP from reaching the server (it can't log in or sync until allowed
          again). Your own server/admin device cannot be restricted.
        </p>
      </div>
    </div>
  );
};
