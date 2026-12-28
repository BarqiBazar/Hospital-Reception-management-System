import { useState } from 'react';
import { staffApi } from '../api/staffApi';

/**
 * Hook for managing category operations
 */
export const useStaff = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Create Staff
     */
    const createStaff = async (formData) => {
        try {
            setIsLoading(true);
            const response = await staffApi.create(formData);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Update an existing staff
     */
    const updateStaff = async (staffId, formData) => {
        try {
            setIsLoading(true);
            const response = await staffApi.update(staffId, formData);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Delete a Staff
     */
    const deleteStaff = async (staffId) => {
        try {
            setIsLoading(true);
            const response = await staffApi.delete(staffId);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get all Satff
     */
    const getAllStaff = async () => {
        try {
            setIsLoading(true);
            const response = await staffApi.getAll();
            return response;
        } catch (error) {
            console.log(error)
        } finally {
            setIsLoading(false);
        }
    };

    /**
 * Get all registered users (admin + staff)
 */
    const getAllRegisteredUsers = async () => {
        try {
            setIsLoading(true);
            return await staffApi.getAllRegisteredUsers();
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Staff Login
     */
    const login = async (credentials) => {
        try {
            setIsLoading(true);
            const response = await staffApi.login(credentials);
            return response;
        } catch (error) {
            throw error
        } finally {
            setIsLoading(false);
        }
    };

    return {
        createStaff,
        deleteStaff,
        getAllStaff,
        getAllRegisteredUsers,
        updateStaff,
        isLoading,
        login
    };
};