import { apiClient } from "@/utils/api/apiClient";

const qs = (params = {}) =>
  Object.entries(params)
    .filter(([, v]) => v !== undefined && v !== null && v !== "")
    .map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`)
    .join("&");

export const ambulanceApi = {
  // ---- Vehicles ----
  listVehicles: async (params = {}) => {
    const response = await apiClient.get(`ambulance/vehicles?${qs(params)}`);
    return response.data;
  },
  createVehicle: async (vehicle) => (await apiClient.post("ambulance/vehicles", vehicle)).data,
  updateVehicle: async (id, vehicle) => (await apiClient.put(`ambulance/vehicle/${id}`, vehicle)).data,
  deleteVehicle: async (id) => (await apiClient.delete(`ambulance/vehicle/${id}`)).data,

  // ---- Drivers ----
  listDrivers: async (params = {}) => {
    const response = await apiClient.get(`ambulance/drivers?${qs(params)}`);
    return response.data;
  },
  createDriver: async (driver) => (await apiClient.post("ambulance/drivers", driver)).data,
  updateDriver: async (id, driver) => (await apiClient.put(`ambulance/driver/${id}`, driver)).data,
  deleteDriver: async (id) => (await apiClient.delete(`ambulance/driver/${id}`)).data,

  // ---- Trips (the dispatch token) ----
  listTrips: async (params = {}) => {
    const response = await apiClient.get(`ambulance/trips?${qs(params)}`);
    return response.data;
  },
  issueTrip: async (trip) => (await apiClient.post("ambulance/trips", trip)).data,
  getTripById: async (id) => (await apiClient.get(`ambulance/trip/${id}`)).data,
  closeTrip: async (id, payload) => (await apiClient.put(`ambulance/trip/${id}/close`, payload)).data,
  cancelTrip: async (id) => (await apiClient.put(`ambulance/trip/${id}/cancel`, {})).data,
  getStats: async () => (await apiClient.get("ambulance/stats")).data,
};
