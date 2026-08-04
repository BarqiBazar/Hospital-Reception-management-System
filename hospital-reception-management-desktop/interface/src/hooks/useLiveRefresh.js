import { useEffect, useRef } from "react";
import getServerLink from "@/conf/AuthServer";

/**
 * Live refresh over Server-Sent Events. Opens ONE EventSource to the server's /events stream and calls
 * `onChange(topic)` whenever a subscribed topic fires (e.g. another desk records a fee → "transactions").
 * The browser's EventSource reconnects automatically, so screens stay live with no polling or reloads.
 *
 * @param {string|string[]} topics - topic name(s) to react to ("transactions" | "queue" | "patients" | "closings" | "expenses" | "staff" | "claims")
 * @param {(topic: string) => void} onChange - called (debounced) when a subscribed topic changes
 * @param {{ debounceMs?: number, enabled?: boolean }} [opts]
 */
export const useLiveRefresh = (topics, onChange, opts = {}) => {
  const { debounceMs = 250, enabled = true } = opts;
  const cbRef = useRef(onChange);
  cbRef.current = onChange;
  const key = Array.isArray(topics) ? topics.join(",") : String(topics || "");

  useEffect(() => {
    if (!enabled || !key) return;
    const wanted = new Set(key.split(",").filter(Boolean));
    let es = null;
    let closed = false;
    let debounce = null;

    const fire = (topic) => {
      clearTimeout(debounce);
      debounce = setTimeout(() => { if (!closed) cbRef.current?.(topic); }, debounceMs);
    };

    (async () => {
      let base = "";
      try { const link = await getServerLink(); base = link?.backendDesktopUrl || ""; } catch { /* fall back */ }
      if (!base) base = "http://localhost:8100";
      base = base.replace(/\/+$/, "");
      if (closed || typeof EventSource === "undefined") return;
      try {
        es = new EventSource(`${base}/events`);
        es.onmessage = (ev) => {
          try {
            const msg = JSON.parse(ev.data);
            if (msg && wanted.has(msg.topic)) fire(msg.topic);
          } catch { /* ignore malformed */ }
        };
        // onerror: EventSource retries on its own; nothing to do.
      } catch { /* SSE unavailable — screens still work via manual refresh */ }
    })();

    return () => {
      closed = true;
      clearTimeout(debounce);
      try { es && es.close(); } catch { /* ignore */ }
    };
  }, [key, enabled, debounceMs]);
};
