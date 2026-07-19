import { useMemo } from 'react';
import { useDoctor } from '@/features/doctors/hooks/useDoctor';
import { useStaff } from '@/features/staff/hooks/useStaff'; // Import staff hook
import { useApiCache } from '../hooks/Performancehooks/useApiCache';

export const useStaffData = (isAdmin) => {
  const { getAllDoctors } = useDoctor();
  const { getAllRegisteredUsers } = useStaff(); // Get all staff/users
  
  // Fetch doctors for dropdown
  const {
    data: doctorsResponse,
    loading: doctorsLoading,
    refetch: refetchDoctors,
  } = useApiCache(
    'doctors', 
    getAllDoctors,
    []
  );

  // Fetch all staff for createdBy lookup
  const {
    data: staffResponse,
    loading: staffLoading,
    refetch: refetchStaff,
    invalidateCache
  } = useApiCache(
    'allStaff', 
    getAllRegisteredUsers,
    []
  );

  const doctors = useMemo(() => {
    return Array.isArray(doctorsResponse?.doctors) ? doctorsResponse.doctors : [];
  }, [doctorsResponse]);

  const allStaff = useMemo(() => {
    return Array.isArray(staffResponse) ? staffResponse : [];
  }, [staffResponse]);

  // StaffMap includes ALL staff (admins, receptionists, doctors, etc.)
  const staffMap = useMemo(() => {
    const map = new Map();
    
    // Add all staff members to the map
    allStaff.forEach(user => {
      if (user?._id) {
        map.set(user._id, user);
      }
    });
    
    // Also add doctors (in case they're not in allStaff)
    doctors.forEach(doctor => {
      if (doctor?._id && !map.has(doctor._id)) {
        map.set(doctor._id, doctor);
      }
    });
    
    return map;
  }, [allStaff, doctors]);

  // Staff options for doctor filter dropdown (only doctors)
  const staffOptions = useMemo(() => [
    { label: 'All Doctors', value: '*' },
    ...(isAdmin ? [] : [{ label: 'My Appointments', value: 'self' }]),
    ...doctors.map(s => ({
      label: s.name || s.username || `Doctor ${s._id?.slice(-6) || 'Unknown'}`,
      value: s._id,
    })),
  ], [doctors, isAdmin]);

  return {
    staffMembers: doctors, // For backwards compatibility
    staffMap, // Now includes ALL staff, not just doctors
    staffOptions,
    loading: doctorsLoading || staffLoading,
    refetchStaff,
    invalidateCache
  };
};