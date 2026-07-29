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
/**
 * Is this 401 actually about the session we hold RIGHT NOW?
 *
 * Requests fired from the login screen carry no token (or the previous user's). They are still in
 * flight when a sign-in succeeds, so their 401 arrives moments AFTER the new session is stored — and
 * unconditionally clearing on it wipes a perfectly good login. That is the "login succeeded, then it
 * bounced me straight back" report: the session lasted ~45ms.
 *
 * So only end the session when the token that FAILED is the token we are currently using.
 */
const failedTokenIsCurrent = async (error) => {
    const sent = `${error?.config?.headers?.Authorization || ""}`.replace(/^Bearer\s+/i, "").trim();
    if (!sent) return false;                    // request carried no token — nothing of ours expired
    try {
        const current = await getAuthData();
        const held = `${current?.token || ""}`.trim();
        if (!held) return false;                // we hold no session — nothing to clear
        return sent === held;                   // stale token from a previous session → ignore
    } catch (e) {
        return false;
    }
};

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
            async (error) => {
                const status = error?.response?.status;
                const code = error?.response?.data?.code;
                if (status === 401 || code === "SESSION_INVALID") {
                    const where = `${error?.config?.method?.toUpperCase?.() || "GET"} ${error?.config?.baseURL || ""}${error?.config?.url || ""}`;
                    if (await failedTokenIsCurrent(error)) {
                        // Our live token really was rejected — end the session.
                        const detail = `session ended by 401: ${where} | code: ${code || "-"} | server: ${error?.response?.data?.message || "-"}`;
                        console.error("[auth]", detail);
                        try { window.electronAPI?.appLog?.("error", detail); } catch (e) { /* ignore */ }
                        handleSessionExpired();
                    } else {
                        // A tokenless / superseded request failed. Let the caller handle it; the
                        // current session is none of its business.
                        const detail = `ignored 401 (outside current session): ${where}`;
                        console.warn("[auth]", detail);
                        try { window.electronAPI?.appLog?.("info", detail); } catch (e) { /* ignore */ }
                    }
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

/**
 * The real axios instance is created asynchronously (it has to resolve the server address first), so
 * `apiClient` is a thin façade that awaits it. Previously this was a bare `let` filled in by a
 * fire-and-forget IIFE — any request issued during that window blew up on `undefined.get`, which on a
 * slow desk looked like a screen that never finished loading.
 */
let clientPromise = null;
const getClient = () => {
    if (!clientPromise) {
        clientPromise = createApiClient().catch((err) => {
            clientPromise = null; // let the next call retry rather than wedging the app
            throw err;
        });
    }
    return clientPromise;
};

// Start resolving immediately so the first real request usually finds it ready.
getClient().catch(() => { /* retried on first use */ });

export const apiClient = {
    get: async (...args) => (await getClient()).get(...args),
    post: async (...args) => (await getClient()).post(...args),
    put: async (...args) => (await getClient()).put(...args),
    delete: async (...args) => (await getClient()).delete(...args),
    request: async (...args) => (await getClient()).request(...args),
};
