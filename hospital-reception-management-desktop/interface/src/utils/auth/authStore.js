/**
 * Cached authentication data to minimize electron store reads
 * @type {Object}
 */
const authCache = {
    data: null,
    timestamp: null,
    expiresIn: 5 * 60 * 1000 // 5 minutes cache
};

/**
 * Gets user authentication data from electron store with caching
 * @returns {Promise<Object|null>} The user data object or null if not found
 */
export const getAuthData = async () => {
    try {
        // Return cached data if valid
        if (
            authCache.data &&
            authCache.timestamp &&
            Date.now() - authCache.timestamp < authCache.expiresIn
        ) {
            return authCache.data;
        }

        // Get fresh data from electron store
        const userData = await window.electronAPI.getUserData();

        if (userData) {
            // Update cache
            authCache.data = userData;
            authCache.timestamp = Date.now();
        } else {
            // Clear cache if no data found
            authCache.data = null;
            authCache.timestamp = null;
        }

        return userData;
    } catch (error) {
        console.error('Error getting auth data:', error);
        authCache.data = null;
        authCache.timestamp = null;
        return null;
    }
};

/**
 * Clears the auth cache
 * Call this when logging out or when auth data needs to be refreshed
 */
export const clearAuthCache = () => {
    authCache.data = null;
    authCache.timestamp = null;
};