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
     * Get all expenses
     */
    const getAllExpenses = async (filter) => {
        try {
            setIsLoading(true);
            const response = await expenseApi.getAll(filter);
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
        getAllExpenses,
        isLoading,
        getAggregatedExpenses
    };
};