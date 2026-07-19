import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { routePermissions } from "@/conf/routePermissions";

/**
 * Route guard. Uses the single shared route→permission map (conf/routePermissions.js) so the
 * guard, the navbar and the login redirect all agree. (Previously this held a stale hardcoded
 * map of old pharmacy routes, which blocked staff from every new HRMS screen.)
 */
function AuthLayout({ children, path }) {
  const navigate = useNavigate();

  const isTokenExpired = (token) => {
    try {
      const payload = JSON.parse(atob(token.split(".")[1]));
      return payload.exp < Math.floor(Date.now() / 1000);
    } catch {
      return true;
    }
  };

  const checkPermissionForPath = (currentPath, permissions) => {
    const permissionKey = routePermissions[currentPath];
    if (!permissionKey) return false;
    const [module, action] = permissionKey.split(".");
    return permissions?.[module]?.[action] || false;
  };

  const getDefaultRoute = (permissions) => {
    for (const [route, permKey] of Object.entries(routePermissions)) {
      if (!permKey) continue;
      const [module, action] = permKey.split(".");
      if (permissions?.[module]?.[action]) return route;
    }
    return "/";
  };

  useEffect(() => {
    const handleLogout = async () => {
      try { await window.electronAPI.deleteUserData(); } catch { /* ignore */ }
      navigate("/admin/login");
    };

    const handleRouting = async () => {
      try {
        const userData = await window.electronAPI.getUserData();
        const isLoginPath = path === "/admin/login" || path === "/staff/login";

        if (userData?.token) {
          if (isTokenExpired(userData.token)) return handleLogout();

          // Super Admin / Admin account bypasses per-module restrictions.
          if (userData.role === "admin") {
            if (isLoginPath) navigate("/");
            return;
          }

          if (isLoginPath) return navigate("/");

          if (!checkPermissionForPath(path, userData.permissions || {})) {
            navigate(getDefaultRoute(userData.permissions || {}) || "/");
          }
        } else if (!isLoginPath) {
          navigate("/admin/login");
        }
      } catch (error) {
        console.error("Error in AuthLayout:", error);
        await handleLogout();
      }
    };

    handleRouting();
  }, [path, navigate]);

  return <>{children}</>;
}

export default AuthLayout;
