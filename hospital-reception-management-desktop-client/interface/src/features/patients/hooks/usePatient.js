import { useState } from 'react';
import { patientApi } from '../api/patientApi';

/**
 * Hook for managing patient operations
 */
export const usePatient = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Create a new patient's data
     */
    const createPatient = async (formData) => {
        try {
            setIsLoading(true);
            const response = await patientApi.create(formData);;
            return response;
        } catch (error) {
            throw error
        } finally {
            setIsLoading(false);
        }
    };

    /**
   * Create a new patient's data
   */
    /**
     * Update a patient. Throws on failure — callers decide what a failed update means for their flow
     * (it used to be swallowed here, so a rejected update looked like a successful save).
     */
    const updatePatient = async (id, formData) => {
        try {
            setIsLoading(true);
            return await patientApi.update(id, formData);
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Delete a patient
     */
    const deletePatient = async (patientId) => {
        try {
            setIsLoading(true);
            const response = await patientApi.delete(patientId);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get all categories
     */
    const getAllPatients = async (page = 0, rows = 10, sortField = "patient_id", sortOrder = 1, filter = "", extra = {}) => {
        try {
            setIsLoading(true);
            const response = await patientApi.getAll(page, rows, sortField, sortOrder, filter, extra);
            return response;
        } catch (error) {
            console.log(error)
        } finally {
            setIsLoading(false);
        }
    };

    return {
        isLoading,
        createPatient,
        deletePatient,
        getAllPatients,
        updatePatient,
    };
};