import axios from 'axios';
import { getAuthData, clearAuthCache } from '../auth/authStore';
import getServerLink from "../../conf/AuthServer";

// Prevents a redirect storm when many requests 401 at once (e.g. a dashboard firing several calls).
let sessionExpiredHandled = false;

/**
 * A 401 means the stored token is no longer valid (expired, or superseded by a newer login — the
 * backend keeps only the last-issued token per account). Clear the session and bounce to login ONCE,
 * so the user re-authenticates instead of staring at broken screens / "Internal Server Error".
 */
const handleSessionExpired = async () => {
    if (sessionExpiredHandled) return;
    sessionExpiredHandled = true;
    // Send the user to the RIGHT login: Super Admin (email) vs staff (username). Read the role
    // BEFORE clearing the session.
    let loginRoute = "#/staff/login";
    try {
        const data = await getAuthData();
        if (data?.role === "admin") loginRoute = "#/admin/login";
    } catch (e) { /* default to staff login */ }
    try {
        clearAuthCache();
        if (window.electronAPI?.deleteUserData) await window.electronAPI.deleteUserData();
    } catch (e) { /* ignore */ }
    const hash = window.location.hash || "";
    if (!hash.includes("/admin/login") && !hash.includes("/staff/login")) {
        window.location.hash = loginRoute;
    }
    // allow future logins to arm the handler again
    setTimeout(() => { sessionExpiredHandled = false; }, 1500);
};

/**
 * Creates an authenticated API client for the electron app
 */
export const createApiClient = async () => {
    try {
        const { backendDesktopUrl } = await getServerLink();

        const api = axios.create({
            baseURL: backendDesktopUrl
        });

        // Resolve the server URL + auth token on EVERY request, so a server IP saved at
        // login (or changed later in System Administration) takes effect without a reload.
        api.interceptors.request.use(async (config) => {
            try {
                const { backendDesktopUrl: current } = await getServerLink();
                if (current) config.baseURL = current;
                const userData = await getAuthData();
                if (userData?.token) {
                    config.headers.Authorization = `Bearer ${userData.token}`;
                }
                return config;
            } catch (error) {
                return Promise.reject(error);
            }
        });

        // On an authentication failure, log out and redirect to login (once) instead of surfacing
        // a cryptic error on every screen. Non-auth errors pass through unchanged.
        api.interceptors.response.use(
            (response) => response,
            (error) => {
                const status = error?.response?.status;
                const code = error?.response?.data?.code;
                if (status === 401 || code === "SESSION_INVALID") {
                    handleSessionExpired();
                }
                return Promise.reject(error);
            }
        );

        return api;
    } catch (error) {
        console.error("Error creating API client", error);
        throw error;
    }
};

let apiClient;
(async () => {
    apiClient = await createApiClient();
})();

export { apiClient };
