import { useEffect } from "react";
import { useNavigate } from "react-router-dom";
import { adminCanOpen, canAccessRoute, resolveLandingRoute } from "@/conf/routePermissions";
import { clearAuthCache } from "@/utils/auth/authStore";

/**
 * Route guard. Uses the single shared route→permission map (conf/routePermissions.js) so the
 * guard, the navbar and the login redirect all agree. (Previously this held a stale hardcoded
 * map of old pharmacy routes, which blocked staff from every new HRMS screen.)
 */
function AuthLayout({ children, path }) {
  const navigate = useNavigate();

  /**
   * Decode a JWT payload. JWTs use base64URL (`-`/`_`, no padding), which `atob` does not accept —
   * restore the standard alphabet and padding first.
   */
  const decodeJwtPayload = (token) => {
    const seg = String(token || "").split(".")[1];
    if (!seg) return null;
    let b64 = seg.replace(/-/g, "+").replace(/_/g, "/");
    b64 += "=".repeat((4 - (b64.length % 4)) % 4);
    const bin = atob(b64);
    // Percent-decode so non-ASCII (e.g. a name in the payload) survives the round trip.
    const json = decodeURIComponent(
      bin.split("").map((c) => "%" + c.charCodeAt(0).toString(16).padStart(2, "0")).join("")
    );
    return JSON.parse(json);
  };

  /**
   * Does the token LOOK expired according to THIS machine's clock?
   *
   * Advisory only — it must never log anyone out. The token's lifetime is stamped by the SERVER's
   * clock, and on a LAN (especially two PCs on a direct cable with no time sync) the two machines can
   * disagree by days. A desk whose clock runs ahead would otherwise reject every token the server
   * issues and bounce the user straight back to the login screen after a successful sign-in.
   *
   * The server validates every request and answers 401 when a token really is dead; that path
   * (handleSessionExpired in utils/api/apiClient) is the one that ends a session. This function only
   * writes a warning so a clock problem is visible in the log instead of looking like a login bug.
   */
  const CLOCK_SKEW_SEC = 300;
  const tokenLooksExpired = (token, report) => {
    let payload = null;
    try { payload = decodeJwtPayload(token); } catch (e) { payload = null; }
    if (!payload) { report?.("token payload unreadable - deferring to the server"); return false; }
    if (typeof payload.exp !== "number") { report?.("token has no exp claim - deferring to the server"); return false; }
    const now = Math.floor(Date.now() / 1000);
    const expired = payload.exp < now - CLOCK_SKEW_SEC;
    if (expired) {
      const days = ((now - payload.exp) / 86400).toFixed(1);
      report?.(`token exp=${payload.exp} now=${now} - this PC reads the token as ${days} days past expiry. `
        + `If sign-in works, the two machines' CLOCKS DISAGREE (the server stamps expiry with its own clock); set both to the correct date/time.`);
    }
    return expired;
  };

  useEffect(() => {
    const say = (m) => { try { window.electronAPI?.appLog?.("error", m); } catch (e) { /* ignore */ } };

    const handleLogout = async (why = "unspecified") => {
      say(`AuthLayout logout from "${path}": ${why}`);
      // Clear the cached identity too — deleting the stored user is not enough, the API client would
      // keep attaching the dead token from memory.
      clearAuthCache();
      try { await window.electronAPI.deleteUserData(); } catch { /* ignore */ }
      // Whoever signs in next needs THEIR settings, not the previous session's.
      window.dispatchEvent(new Event(AUTH_CHANGED_EVENT));
      navigate("/admin/login");
    };

    const handleRouting = async () => {
      try {
        const userData = await window.electronAPI.getUserData();
        const isLoginPath = path === "/admin/login" || path === "/staff/login";

        if (userData?.token) {
          // Advisory only: warn, never log out. The server decides — see tokenLooksExpired above.
          tokenLooksExpired(userData.token, (why) => say(`token check (advisory, NOT logging out): ${why}`));

          // Super Admin / Admin account bypasses per-module restrictions.
          if (userData.role === "admin") {
            if (isLoginPath || !adminCanOpen(path)) navigate("/");   // the technician's work screens are not the Super Admin's
            return;
          }

          const permissions = userData.permissions || {};
          if (isLoginPath) return navigate(resolveLandingRoute(permissions, userData.staffRole));

          // Bounce to a screen this account can actually open — never to whichever route happened to
          // sort first in the permission map.
          if (!canAccessRoute(path, permissions)) {
            navigate(resolveLandingRoute(permissions, userData.staffRole));
          }
        } else if (!isLoginPath) {
          say(`AuthLayout: no stored token while on "${path}" -> back to login`);
          navigate("/admin/login");
        }
      } catch (error) {
        console.error("Error in AuthLayout:", error);
        await handleLogout(`threw: ${error?.message || error}`);
      }
    };

    handleRouting();
  }, [path, navigate]);

  return <>{children}</>;
}

export default AuthLayout;
