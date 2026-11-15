import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { labLanding } from "./labNav";

/** "/" in the Laboratory app: go to the first screen this account may open. */
const LabHome = () => {
  const [target, setTarget] = useState(undefined);
  useEffect(() => {
    let live = true;
    (async () => {
      let u = null;
      try { u = await window.electronAPI?.getUserData?.(); } catch (e) { u = null; }
      if (live) setTarget(labLanding(u) || "/staff/login");
    })();
    return () => { live = false; };
  }, []);
  if (target === undefined) return null;
  return <Navigate to={target} replace />;
};

export default LabHome;
