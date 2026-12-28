import { useState } from "react";
import { ambulanceApi } from "../api/ambulanceApi";

/**
 * Hook for the Ambulance module — vehicles, drivers, and trips (the dispatch token). One hook for
 * all three, mirroring the shared `dbAmbulance` on the server: the screens that use this almost
 * always need more than one of them at once (issuing a trip needs both vehicle and driver lists).
 */
export const useAmbulance = () => {
  const [isLoading, setIsLoading] = useState(false);

  const run = async (fn) => {
    try {
      setIsLoading(true);
      return await fn();
    } finally {
      setIsLoading(false);
    }
  };

  return {
    isLoading,

    // Vehicles
    getVehicles: (params) => run(() => ambulanceApi.listVehicles(params)),
    createVehicle: (vehicle) => run(() => ambulanceApi.createVehicle(vehicle)),
    updateVehicle: (id, vehicle) => run(() => ambulanceApi.updateVehicle(id, vehicle)),
    deleteVehicle: (id) => run(() => ambulanceApi.deleteVehicle(id)),

    // Drivers
    getDrivers: (params) => run(() => ambulanceApi.listDrivers(params)),
    createDriver: (driver) => run(() => ambulanceApi.createDriver(driver)),
    updateDriver: (id, driver) => run(() => ambulanceApi.updateDriver(id, driver)),
    deleteDriver: (id) => run(() => ambulanceApi.deleteDriver(id)),

    // Trips
    getTrips: (params) => run(() => ambulanceApi.listTrips(params)),
    getTripById: (id) => run(() => ambulanceApi.getTripById(id)),
    issueTrip: (trip) => run(() => ambulanceApi.issueTrip(trip)),
    closeTrip: (id, payload) => run(() => ambulanceApi.closeTrip(id, payload)),
    cancelTrip: (id) => run(() => ambulanceApi.cancelTrip(id)),
    getStats: () => run(() => ambulanceApi.getStats()),
  };
};
