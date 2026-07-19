import { useState } from 'react';
import {getMacAddressService} from "../utils/macAddress"

/**
 * Hook for managing stock operations
 */
export const useMacAddress = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Get Mac Address
     */
    const getMacAddress = async () => {
        try {
            setIsLoading(true);
            const response = await getMacAddressService.getMacAddress();
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    return {
        getMacAddress,
        isLoading
    };
};