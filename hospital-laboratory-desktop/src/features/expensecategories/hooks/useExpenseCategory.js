import { useState } from 'react';
import { expensecategoryApi } from '../api/ExpensecategoryApi';

/**
 * Hook for managing category operations
 */
export const useExpenseCategory = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Create a new category
     */
    const createCategory = async (categoryName) => {
        try {
            setIsLoading(true);
            const response = await expensecategoryApi.create(categoryName);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };
    /**
     * Update an existing category
     */
    const updateCategory = async (categoryId, categoryName) => {
        try {
            setIsLoading(true);
            const response = await expensecategoryApi.update(categoryId, categoryName);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Delete a category
     */
    const deleteCategory = async (categoryId) => {
        try {
            setIsLoading(true);
            const response = await expensecategoryApi.delete(categoryId);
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
    const getAllCategories = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "", startDate = null, endDate = null) => {
        try {
            setIsLoading(true);
            const response = await expensecategoryApi.getAll(page, rows, sortField, sortOrder, filter, startDate, endDate);
            return response;
        } catch (error) {
            console.log(error);
            return { categories: [], totalCategories: 0 };
        } finally {
            setIsLoading(false);
        }
    };


    return {
        createCategory,
        updateCategory,
        deleteCategory,
        getAllCategories,
        isLoading
    };
};