import { useState } from 'react';
import { settingsApi } from "../api/settingApi"

/**
 * Hook for managing setting operations
 */
export const useSetting = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Add Setting
     */
    const createSetting = async (settings) => {
        try {
            setIsLoading(true);
            const response = await settingsApi.create(settings);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get settings
     */
    const getAllSettings = async () => {
        try {
            setIsLoading(true);
            const response = await settingsApi.getAll();
            return response;
        } catch (error) {
            console.log(error)
        } finally {
            setIsLoading(false);
        }
    };

    return {
        createSetting,
        getAllSettings,
        isLoading
    };
};