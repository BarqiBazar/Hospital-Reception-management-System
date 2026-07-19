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
    const updatePatient = async (id, formData) => {
        try {
            setIsLoading(true);
            const response = await patientApi.update(id, formData);
            return response;
            return;
        } catch (error) {
            console.error("Error while updating patient: ", error)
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
    const getAllPatients = async (page = 0, rows = 10, sortField = "patient_id", sortOrder = 1, filter = "") => {
        try {
            setIsLoading(true);
            const response = await patientApi.getAll(page, rows, sortField, sortOrder, filter);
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