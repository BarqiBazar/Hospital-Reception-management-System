import { useEffect, useState } from "react";
import { Outlet, useLocation, useNavigate } from "react-router-dom";
import { Menubar } from "primereact/menubar";
import { Button } from "primereact/button";
import { clearAuthCache } from "@/utils/auth/authStore";
import { labNavItems, canUseLabApp } from "./labNav";

/**
 * Frame of the Laboratory app: a top bar with only the laboratory screens, the signed-in name, and Sign out.
 * The HMS navbar (fees, patients, staff...) is deliberately not used here.
 */
const LabLayout = () => {
  const navigate = useNavigate();
  const location = useLocation();
  const [user, setUser] = useState(null);

  useEffect(() => {
    let live = true;
    (async () => {
      let u = null;
      try { u = await window.electronAPI?.getUserData?.(); } catch (e) { u = null; }
      if (!live) return;
      if (!canUseLabApp(u)) { navigate("/staff/login", { replace: true }); return; }
      setUser(u);
    })();
    return () => { live = false; };
  }, [navigate]);

  useEffect(() => { window.scrollTo({ top: 0, left: 0 }); }, [location.pathname]);

  const signOut = async () => {
    clearAuthCache();
    try { await window.electronAPI?.deleteUserData?.(); } catch (e) { /* ignore */ }
    navigate("/staff/login", { replace: true });
  };

  const model = labNavItems(user).map((i) => ({
    label: i.label, icon: i.icon, command: () => navigate(i.path),
    className: location.pathname.startsWith(i.path) ? "hms-nav-active" : "",
  }));

  const end = (
    <div className="flex items-center gap-3 pr-1">
      <span className="text-sm text-gray-600">{user?.name || ""}<span className="text-xs text-gray-400"> · {user?.role === "admin" ? "Super Admin" : "Laboratory Technician"}</span></span>
      <Button label="Sign out" icon="pi pi-sign-out" size="small" outlined onClick={signOut} />
    </div>
  );

  if (!user) return <div className="p-6 text-sm text-gray-500">Loading…</div>;
  return (
    <div className="px-3 md:px-5 pb-8" style={{ minHeight: "100vh" }}>
      <div className="sticky top-0 z-50 -mx-3 md:-mx-5 px-3 md:px-5 pt-3 pb-2 hms-sticky-nav">
        <Menubar model={model} start={<span className="font-bold text-blue-800 pr-4"><i className="pi pi-flask mr-2" />Laboratory</span>} end={end} className="bg-white" />
      </div>
      <div key={location.pathname} className="w-full hms-page relative pt-3" style={{ zIndex: 0 }}>
        <Outlet />
      </div>
    </div>
  );
};

export default LabLayout;
