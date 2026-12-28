import { useEffect, useState } from "react";
import { Navigate } from "react-router-dom";
import { labLanding } from "./labNav";
import { endForeignSession } from "./labSession";

/** "/" in the Laboratory app: go to the first screen this account may open. */
const LabHome = () => {
  const [target, setTarget] = useState(undefined);
  useEffect(() => {
    let live = true;
    (async () => {
      let u = null;
      try { u = await window.electronAPI?.getUserData?.(); } catch (e) { u = null; }
      const landing = labLanding(u);
      if (!landing && u) await endForeignSession();   // an account this app does not accept: end its session so sign-in is not bounced back here
      if (live) setTarget(landing || "/staff/login");
    })();
    return () => { live = false; };
  }, []);
  if (target === undefined) return null;
  return <Navigate to={target} replace />;
};

export default LabHome;
