import { useState } from 'react';
import { doctorApi } from '../api/doctorApi';

/**
 * Hook for managing doctor operations
 */
export const useDoctor = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Create a new doctor
     */
    const createDoctor = async (doctor) => {
        try {
            setIsLoading(true);
            const response = await doctorApi.create(doctor);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Update an existing doctor
     */
    const updateDoctor = async (doctorId, doctor) => {
        try {
            setIsLoading(true);
            const response = await doctorApi.update(doctorId, doctor);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Delete a doctor
     */
    const deleteDoctor = async (doctorId) => {
        try {
            setIsLoading(true);
            const response = await doctorApi.delete(doctorId);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get all doctors
     */
    const getAllDoctors = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "") => {
        try {
            setIsLoading(true);
            const response = await doctorApi.getAll(page, rows, sortField, sortOrder, filter);
            return response;
        } catch (error) {
            console.log(error);
            return { doctors: [], totalDoctors: 0 }; // Default fallback
        } finally {
            setIsLoading(false);
        }
    };

    return {
        createDoctor,
        updateDoctor,
        deleteDoctor,
        getAllDoctors,
        isLoading,
    };
};