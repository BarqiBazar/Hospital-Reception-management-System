import { useEffect, useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import { Button } from "primereact/button";
import { useLiveRefresh } from "@/hooks/useLiveRefresh";
import { clearAuthCache } from "@/utils/auth/authStore";
import { useDeskUpdate } from "../hooks/useDeskUpdate";
import { DeskUpdatePanel } from "./DeskUpdatePanel";

const NOTICE_MS = 3 * 60 * 1000;

/** The sign-in screen shows its own update panel. */
const isSignIn = (path) => path === "/admin/login" || path === "/staff/login";

/**
 * Notices that must be visible on every screen:
 *  - the server is about to be updated (finish and save);
 *  - on a signed-in desk, an update is ready, or the desk no longer matches the server (then work is stopped).
 */
export const SystemNotices = () => {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const desk = useDeskUpdate();
  const [serverUpdating, setServerUpdating] = useState(false);

  useLiveRefresh("server-update", () => setServerUpdating(true));
  useEffect(() => {
    if (!serverUpdating) return undefined;
    const id = setTimeout(() => setServerUpdating(false), NOTICE_MS);
    return () => clearTimeout(id);
  }, [serverUpdating]);

  const signOut = async () => {
    clearAuthCache();
    try { await window.electronAPI?.deleteUserData?.(); } catch { /* ignore */ }
    navigate("/staff/login");
  };

  const signedInDesk = desk.isDesk && !isSignIn(pathname);

  return (
    <>
      {serverUpdating && (
        <div className="fixed top-0 left-0 right-0 text-center text-sm font-semibold py-2 px-3" role="alert"
          style={{ zIndex: 2000, background: "#fef3c7", color: "#92400e", borderBottom: "1px solid #fcd34d" }}>
          <i className="pi pi-exclamation-triangle mr-2" />
          The server is about to be updated. Finish and save your work now. It returns in a few minutes.
        </div>
      )}
      {signedInDesk && desk.problem && (
        <div className="fixed inset-0 flex items-center justify-center p-4" style={{ zIndex: 1900, background: "rgba(15,23,42,0.75)" }}>
          <div className="card p-4 w-full" style={{ maxWidth: "26rem", background: "#fff" }}>
            <DeskUpdatePanel desk={desk} />
            <Button type="button" className="mt-3" size="small" outlined severity="secondary" icon="pi pi-sign-out" label="Sign out" onClick={signOut} />
          </div>
        </div>
      )}
      {signedInDesk && !desk.problem && desk.update?.phase === "ready" && (
        <div className="fixed bottom-0 right-0 m-3" style={{ zIndex: 1800, maxWidth: "22rem" }}>
          <DeskUpdatePanel desk={desk} />
        </div>
      )}
    </>
  );
};
