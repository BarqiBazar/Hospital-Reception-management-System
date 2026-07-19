import { useState, useEffect } from "react";
import { canDelete } from "../utils/permissions";

export const useAuth = () => {
    const [userPermissions, setUserPermissions] = useState({});
    const [userRole, setUserRole] = useState("");
    const [isAdmin, setIsAdmin] = useState(false);
    const [staffRole, setStaffRole] = useState("");
    const [department, setDepartment] = useState(null);
    const [defaultCategory, setDefaultCategory] = useState(null);
    const [isSuperAdmin, setIsSuperAdmin] = useState(false);
    const [userId, setUserId] = useState("");

    useEffect(() => {
        const fetchUserData = async () => {
            const userData = await window.electronAPI.getUserData();
            const role = userData?.role || "";

            setUserId(userData?.id || "");
            setUserRole(role);
            setIsAdmin(role === "admin");
            setIsSuperAdmin(role === "admin" && userData?.isSuperAdmin === true);
            setUserPermissions(userData?.permissions || {});
            setStaffRole(userData?.staffRole || "");
            setDepartment(userData?.department || null);
            setDefaultCategory(userData?.defaultCategory || null);
        };

        fetchUserData();
    }, []);

    /**
     * Check if the user has permission to delete for a given module
     * @param {string} module - The module to check (e.g., 'categories', 'products')
     * @returns {boolean} - True if the user has delete permission, false otherwise
     */
    const hasDeletePermission = (module) => {
        return isAdmin || canDelete(userPermissions, module);
    };

    return { userPermissions, userRole, isAdmin, isSuperAdmin, staffRole, department, defaultCategory, userId, hasDeletePermission };
};