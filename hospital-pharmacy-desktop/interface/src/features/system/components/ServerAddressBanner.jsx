import { useState, useEffect } from "react";
import { Button } from "primereact/button";
import { useSystem } from "../hooks/useSystem";

const isPrivate = (ip) => /^(192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip || "");

/**
 * Shows the address reception desks use to reach THIS server (its LAN IP + port), with a copy button
 * and a suggestion to pin a static IP so the address never changes. Super-Admin / server screen only.
 */
export const ServerAddressBanner = () => {
  const { getInfo } = useSystem();
  const [info, setInfo] = useState(null);
  const [copied, setCopied] = useState(false);
  const [showHow, setShowHow] = useState(false);
  const [open, setOpen] = useState(false); // collapsed by default — reveal on toggle

  useEffect(() => {
    let on = true;
    getInfo().then((d) => on && setInfo(d)).catch(() => {});
    return () => { on = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const ips = (info?.serverIps || []).filter((ip) => ip && !/^127\.|^169\.254\.|^::1$/.test(ip));
  const port = info?.serverPort || 8100;
  const primary = ips.find(isPrivate) || ips[0];
  if (!primary) return null;
  const url = `http://${primary}:${port}`;
  const others = ips.filter((i) => i !== primary).map((i) => `http://${i}:${port}`);

  const copy = async () => {
    try { await navigator.clipboard.writeText(url); setCopied(true); setTimeout(() => setCopied(false), 1500); } catch { /* ignore */ }
  };

  return (
    <div className="card p-0 overflow-hidden mb-4" style={{ borderLeft: "4px solid #2563eb", background: "#f8fbff" }}>
      {/* Collapsed toggle header (hidden by default) */}
      <button type="button" onClick={() => setOpen((o) => !o)}
        className="w-full flex items-center gap-3 px-3 py-2.5 text-left transition-colors hover:bg-blue-50/50">
        <span className="flex items-center justify-center h-9 w-9 rounded-lg shrink-0" style={{ background: "#dbeafe", color: "#2563eb" }}>
          <i className="pi pi-server" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="text-sm font-semibold" style={{ color: "#1e3a8a" }}>Server address &amp; connection</div>
          <div className="text-xs text-gray-500">{open ? "The address reception desks use" : "Tap to view the address desks connect to"}</div>
        </div>
        <i className={`pi ${open ? "pi-angle-up" : "pi-angle-down"} text-gray-400`} />
      </button>

      {/* Details — only when expanded */}
      {open && (
        <div className="px-3 pb-3 pt-1" style={{ borderTop: "1px solid #eef2f6" }}>
          <div className="flex flex-wrap items-end gap-2 mt-2">
            <div className="min-w-0">
              <div className="text-xs text-gray-500">Reception desks connect to</div>
              <div className="text-lg font-extrabold" style={{ color: "#1e3a8a" }}>{url}</div>
              {others.length > 0 && <div className="text-[11px] text-gray-400 truncate">Also reachable: {others.join("   •   ")}</div>}
            </div>
            <div className="ml-auto flex items-center gap-2">
              <Button icon={copied ? "pi pi-check" : "pi pi-copy"} label={copied ? "Copied" : "Copy"} size="small" outlined onClick={copy} />
              <Button icon="pi pi-info-circle" label="Make it permanent" size="small" text onClick={() => setShowHow((s) => !s)} />
            </div>
          </div>

          <div className="mt-2 text-sm rounded-lg p-2.5 flex items-start gap-2" style={{ background: "#eff6ff", color: "#1e40af" }}>
            <i className="pi pi-lightbulb mt-0.5" />
            <div>
              <b>Tip — give this PC a static IP.</b> This address can change after a reboot. Pin a fixed
              (static) IP so <b>{url}</b> never changes and every desk keeps connecting automatically.
              {showHow && (
                <ol className="list-decimal ml-5 mt-1.5 space-y-0.5 text-[13px]">
                  <li>Open Windows <b>Settings → Network &amp; Internet → Ethernet</b>.</li>
                  <li><b>IP settings → Edit → Manual</b>, then turn on <b>IPv4</b>.</li>
                  <li>Set the IP to <b>{primary}</b> (the current one) with your subnet mask &amp; gateway.</li>
                  <li>Easier alternative: in your router, <b>reserve this PC&apos;s IP by its MAC address</b> (DHCP reservation).</li>
                  <li>Allow it through the firewall once — <b>TCP + UDP {port}</b> (see the LAN setup guide).</li>
                </ol>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default ServerAddressBanner;
