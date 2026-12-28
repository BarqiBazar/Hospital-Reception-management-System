import { useState, useEffect, useRef } from "react";
import { DEFAULT_LOGO } from "@/assets/defaultLogo";

/**
 * Reassuring PROGRESS loader for genuinely heavy operations (report builds, big range queries) where
 * there's no real progress signal from the server. A branded ring + a percentage that eases toward
 * ~93% over `expectedMs`, with staged messages that tell the user WHAT is happening — then it snaps to
 * 100% the moment `done` flips true. Reduces "is it stuck?" anxiety on multi-second waits.
 *
 * Props:
 *  - title       headline (e.g. "Preparing the yearly report…")
 *  - stages      [{ at: <percent>, text }] — the label shown once pct passes each threshold
 *  - expectedMs  rough duration to pace the climb (default 6000)
 *  - done        set true when the data has arrived → jumps to 100%
 */
export const ProgressLoader = ({
  title = "Working…",
  stages = [{ at: 0, text: "Starting…" }],
  expectedMs = 6000,
  done = false,
  size = 72,
}) => {
  const [pct, setPct] = useState(3);
  const startRef = useRef(Date.now());

  useEffect(() => {
    startRef.current = Date.now();
    setPct(3);
    const id = setInterval(() => {
      const t = Date.now() - startRef.current;
      const target = 93 * (1 - Math.exp(-(t / expectedMs) * 2.2)); // ease-out toward 93%
      setPct((p) => (p >= 100 ? p : Math.max(p, Math.min(93, target))));
    }, 120);
    return () => clearInterval(id);
  }, [expectedMs]);

  useEffect(() => { if (done) setPct(100); }, [done]);

  const shown = Math.round(pct);
  const stage = [...stages].sort((a, b) => b.at - a.at).find((s) => shown >= s.at) || stages[0];
  const ring = size + 16;

  return (
    <div className="w-full flex flex-col items-center justify-center py-10 gap-4">
      <div className="hms-loader" style={{ width: ring, height: ring }}>
        <span className="hms-loader__ring" />
        <span className="hms-loader__logo" style={{ width: size, height: size }}>
          <img src={DEFAULT_LOGO} alt="loading" style={{ width: size * 0.66, height: size * 0.66, objectFit: "contain" }} />
        </span>
      </div>
      <div className="text-center">
        <div className="text-3xl font-extrabold" style={{ color: "#2563eb" }}>{shown}%</div>
        <div className="text-sm font-semibold text-gray-700 mt-0.5">{title}</div>
        <div className="text-xs text-gray-500 mt-0.5">{stage?.text || ""}</div>
      </div>
      <div style={{ width: "min(420px, 80%)" }}>
        <div style={{ height: 8, borderRadius: 999, background: "#e5e7eb", overflow: "hidden" }}>
          <div style={{ height: "100%", width: `${shown}%`, borderRadius: 999, background: "linear-gradient(90deg,#2563eb,#1e40af)", transition: "width .2s ease" }} />
        </div>
      </div>
    </div>
  );
};

export default ProgressLoader;
