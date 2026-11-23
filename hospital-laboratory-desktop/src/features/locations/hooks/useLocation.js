import { useState } from 'react';
import { locationApi } from '../api/locationApi';

/**
 * Hook for managing location hierarchy operations
 */
export const useLocation = () => {
  const [isLoading, setIsLoading] = useState(false);

  const createLocation = async (location) => {
    try {
      setIsLoading(true);
      return await locationApi.create(location);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const updateLocation = async (locationId, location) => {
    try {
      setIsLoading(true);
      return await locationApi.update(locationId, location);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const deleteLocation = async (locationId) => {
    try {
      setIsLoading(true);
      return await locationApi.delete(locationId);
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  const getAllLocations = async (page = 0, rows = 10, sortField = "name", sortOrder = 1, filter = "") => {
    try {
      setIsLoading(true);
      return await locationApi.getAll(page, rows, sortField, sortOrder, filter);
    } catch (error) {
      console.log(error);
      return { locations: [], totalLocations: 0 };
    } finally {
      setIsLoading(false);
    }
  };

  // Returns just the array of location docs for a level (no loading-state churn on the table).
  const getChildren = async (type, parentId) => {
    try {
      const response = await locationApi.getChildren(type, parentId);
      return response?.locations || [];
    } catch (error) {
      console.log(error);
      return [];
    }
  };

  const seedLocations = async () => {
    try {
      setIsLoading(true);
      return await locationApi.seed();
    } catch (error) {
      throw error;
    } finally {
      setIsLoading(false);
    }
  };

  return {
    createLocation,
    updateLocation,
    deleteLocation,
    getAllLocations,
    getChildren,
    seedLocations,
    isLoading,
  };
};
