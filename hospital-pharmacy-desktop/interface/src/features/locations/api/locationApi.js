import { apiClient } from '../../../utils/api/apiClient';

/**
 * Location hierarchy API service (District -> Tehsil -> Union Council -> Village), Phase 4.
 */
export const locationApi = {
  // `location` payload: { name, type, parentId, status }
  create: async (location) => {
    const response = await apiClient.post('locations', location);
    return response.data;
  },
  update: async (locationId, location) => {
    const response = await apiClient.put(`location/${locationId}`, location);
    return response.data;
  },
  getAll: async (page = 0, rows = 10, sortField, sortOrder, filter) => {
    const response = await apiClient.get(
      `locations?page=${page}&rows=${rows}&sortField=${sortField}&sortOrder=${sortOrder}&filter=${filter}`
    );
    return response.data;
  },
  delete: async (locationId) => {
    const response = await apiClient.delete(`location/${locationId}`);
    return response.data;
  },
  // Level lookup for cascading selectors / parent pickers.
  //   getChildren(type, parentId) -> children of that exact parent (pass "" for districts)
  //   getChildren(type)           -> every node of that type
  getChildren: async (type, parentId) => {
    let url = `locations?type=${encodeURIComponent(type)}`;
    if (parentId !== undefined && parentId !== null) {
      url += `&parentId=${encodeURIComponent(parentId)}`;
    }
    const response = await apiClient.get(url);
    return response.data;
  },
  seed: async () => {
    const response = await apiClient.post('locations/seed', {});
    return response.data;
  },
};
