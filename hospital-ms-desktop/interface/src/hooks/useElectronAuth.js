import { useState, useEffect, useCallback } from 'react';
import { getAuthData, clearAuthCache } from '../utils/auth/authStore';

/**
 * Hook for managing authentication state in electron app
 * @returns {Object} Authentication state and methods
 */
export const useElectronAuth = () => {
    const [authData, setAuthData] = useState(null);
    const [isLoading, setIsLoading] = useState(true);
    const [error, setError] = useState(null);

    /**
     * Refreshes authentication data from electron store
     */
    const refreshAuth = useCallback(async () => {
        try {
            setIsLoading(true);
            setError(null);
            const data = await getAuthData();
            setAuthData(data);
        } catch (err) {
            setError(err.message);
            setAuthData(null);
        } finally {
            setIsLoading(false);
        }
    }, []);

    /**
     * Clears authentication state
     */
    const logout = useCallback(() => {
        clearAuthCache();
        setAuthData(null);
    }, []);

    // Load auth data on mount
    useEffect(() => {
        refreshAuth();
    }, [refreshAuth]);

    return {
        authData,
        isLoading,
        error,
        refreshAuth,
        logout,
        isAuthenticated: !!authData?.token
    };
};