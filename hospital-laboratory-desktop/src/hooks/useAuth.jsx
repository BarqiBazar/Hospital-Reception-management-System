import { useState, useEffect } from "react";
import { canDelete } from "../utils/permissions";

export const useAuth = () => {
    const [userPermissions, setUserPermissions] = useState({});
    const [userRole, setUserRole] = useState("");
    const [isAdmin, setIsAdmin] = useState(false);
    const [staffRole, setStaffRole] = useState("");
    const [opdType, setOpdType] = useState("");
    const [department, setDepartment] = useState(null);
    const [allowedOpds, setAllowedOpds] = useState([]);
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
            setOpdType(userData?.opdType || "");
            setDepartment(userData?.department || null);
            setAllowedOpds(Array.isArray(userData?.allowedOpds) ? userData.allowedOpds : []);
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

    return { userPermissions, userRole, isAdmin, isSuperAdmin, staffRole, opdType, department, allowedOpds, defaultCategory, userId, hasDeletePermission };
};