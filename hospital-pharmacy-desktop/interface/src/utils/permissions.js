/**
 * Check if the user has the required permission for a given module and action
 * @param {Object} permissions - Permissions object from the user data
 * @param {string} module - The module to check (e.g., 'categories', 'products')
 * @param {string} action - The action to check (e.g., 'edit', 'view', 'delete')
 * @returns {boolean} - True if the user has the required permission, false otherwise
 */
export const hasPermission = (permissions, module, action) => {
    if (!permissions || !module || !action) return false;
    return permissions[module]?.[action] || false;
};

/**
 * Check if the user has delete permission for a given module
 * @param {Object} permissions - Permissions object from the user data
 * @param {string} module - The module to check (e.g., 'categories', 'products')
 * @returns {boolean} - True if the user has delete permission, false otherwise
 */
export const canDelete = (permissions, module) => {
    return hasPermission(permissions, module, "delete");
};