import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import Layout from "../Layout.jsx";
import { canUseLabApp } from "./labNav";
import { endForeignSession } from "./labSession";

/**
 * Frame of the Laboratory Desk: the SAME layout and top bar as the Server Station and the Reception Desk (Layout -> Navbar).
 * The Navbar knows it is running in the Laboratory app (preload appMode "laboratory") and offers only the laboratory links.
 * This wrapper only refuses an account that may not use the Laboratory app and sends it back to the sign-in screen.
 */
const LabLayout = () => {
  const navigate = useNavigate();
  useEffect(() => {
    let live = true;
    (async () => {
      let u = null;
      try { u = await window.electronAPI?.getUserData?.(); } catch (e) { u = null; }
      if (!live) return;
      if (!canUseLabApp(u)) {
        if (u) await endForeignSession();   // otherwise the route guard bounces the stored session back here and this loops
        if (live) navigate("/staff/login", { replace: true });
      }
    })();
    return () => { live = false; };
  }, [navigate]);

  // The frame is drawn at once (no blank "Loading…" page between sign-in and the first screen). Every screen is also guarded by
  // AuthLayout, and an account that may not be here is sent back to sign-in as soon as its stored user is read.
  return <Layout />;
};

export default LabLayout;
