import { useState } from 'react';
import { expenseApi } from '../api/expenseApi';

/**
 * Hook for managing expense operations
 */
export const useExpense = () => {
    const [isLoading, setIsLoading] = useState(false);

    /**
     * Create a new expense
     */
    const createExpense = async (description, amount,selectedCategory) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.create(description, amount,selectedCategory);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Update an existing expense
     */
    const updateExpense = async (id, { description, amount, selectedCategory }) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.update(id, { description, amount, selectedCategory });
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Delete an expense
     */
    const deleteExpense = async (id) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.remove(id);
            return response;
        } catch (error) {
            throw error;
        } finally {
            setIsLoading(false);
        }
    };

    /**
     * Get all expenses
     */
    const getAllExpenses = async (filter, startDate = null, endDate = null, opts = {}) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.getAll(filter, startDate, endDate, opts);
            return response;
        } catch (error) {
            console.log(error)
        } finally {
            setIsLoading(false);
        }
    };

    /**
    * Get all expenses
    */
    const getAggregatedExpenses = async (period) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.getAggregatedExpenses(period);
            return response;
        } catch (error) {
            console.log(error)
        } finally {
            setIsLoading(false);
        }
    };

    return {
        createExpense,
        updateExpense,
        deleteExpense,
        getAllExpenses,
        isLoading,
        getAggregatedExpenses
    };
};