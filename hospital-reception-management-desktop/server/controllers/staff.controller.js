const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { dbStaff } = require("../db/config");
const { logError, logInfo } = require("../utils/logger");
const eventBus = require("../utils/eventBus");

// User management is the Super Admin's job only (paper-slip model, 2026-07). The Medical Superintendent
// no longer creates/edits/deletes accounts. Scope every staff record to the owning hospital admin.
const canManageStaff = (req) => req.user.role === "admin";
const scopeKey = (req) => (req.user.role === "admin" ? req.user._id : req.user.adminId);

/**
 * Function to create staff members
 * @param {*} req 
 * @param {*} res 
 * @returns 
 */
const createStaffMember = async (req, res) => {
  const { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory, allowedOpds, opdType } = req.body;

  try {
    // Super Admin + Medical Superintendent may manage staff.
    if (!canManageStaff(req)) {
      return res.status(403).json({ message: "You are not allowed to manage staff accounts" });
    }
    // Only the Super Admin can create another Medical Superintendent (staffRole "admin").
    if (req.user.role !== "admin" && staffRole === "admin") {
      return res.status(403).json({ message: "Only the Super Admin can create a Medical Superintendent account." });
    }
    const adminScope = scopeKey(req);

    // Check if any staff member with the same username, CNIC, or contact number exists under the same admin
    const existingUsername = await dbStaff.query("staff/byAdminIdUsernameCnicAndContactNumber", {
      key: [adminScope, username],
    });

    const existingCnic = await dbStaff.query("staff/byAdminIdUsernameCnicAndContactNumber", {
      key: [adminScope, cnic],
    });

    const existingContact = await dbStaff.query("staff/byAdminIdUsernameCnicAndContactNumber", {
      key: [adminScope, contactNumber],
    });

    if (existingUsername.rows.length > 0 || existingCnic.rows.length > 0 || existingContact.rows.length > 0) {
      logError(
        "STAFF CONTROLLER - CREATE STAFF MEMBER: Username, CNIC, or Contact Number already exists",
        username
      );
      return res.status(400).json({ message: "Username, CNIC, or Contact Number already exists" });
    }

    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);

    // Create new staff member
    const newStaffMember = {
      _id: uuid(),
      adminId: adminScope,
      name: name ?? "",
      cnic: cnic ?? "",
      contactNumber: contactNumber ?? "",
      username: username ?? "",
      password: hashedPassword,
      permissions,
      // Government-hospital role model (Phase 9): receptionist | accountant, + department (OPD) scope.
      staffRole: staffRole || "receptionist",
      // A receptionist works ONE desk TYPE: general | emergency | specialist (paper-slip model).
      opdType: opdType || "",
      // Legacy OPD scope (kept for older data / collection enforcement until the flow is reworked):
      // department = home OPD; allowedOpds = the desks they may collect under (see utils/opdScope.js).
      department: department || null,
      allowedOpds: Array.isArray(allowedOpds) ? allowedOpds : [],
      // Default visit category snapshot { id, name, code, billingType } — auto-selected at fee collection.
      defaultCategory: defaultCategory || null,
      salary: salary ?? 0,
      lastLogin: "N/A",
      createdAt: new Date().toISOString(),
    };

    await dbStaff.put(newStaffMember);

    eventBus.broadcast("staff");
    return res.status(201).json({ message: "Staff member created successfully" });
  } catch (err) {
    logError("STAFF CONTROLLER - CREATE STAFF MEMBER: ", err.message);
    console.error(err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * Function to get staff members that are created by admin
 * @param {*} req 
 * @param {*} res 
 * @returns 
 */
const getStaffMembers = async (req, res) => {
  try {
    if (!canManageStaff(req) && !req.user.permissions?.staff?.view) {
      return res.status(403).json({ message: "Not allowed to view staff" });
    }

    const result = await dbStaff.query("staff/byAdminId", {
      key: scopeKey(req),
    });
    res.json(result.rows.map((row) => row.value));
  } catch (err) {
    console.error(err.message);
    logError("STAFF CONTROLLER - GET STAFF MEMBERS: ", err.message);
    return res.status(500).json({ message: "Internal Server Error" });

  }
};

/**
 * Function to log in staff memeber
 * @param {*} req 
 * @param {*} res 
 * @returns 
 */
const staffLogin = async (req, res) => {
  const { username, password } = req.body;
  try {
    const existingStaff = await dbStaff.query('staff/byUsername', {
      key: username,
      include_docs: true
    });

    if (existingStaff.rows.length === 0) {
      logError('STAFF CONTROLLER - LOGIN: Invalid username', username);
      return res.status(401).json({ message: "Invalid username or password" });
    }

    const staffMember = existingStaff.rows[0].doc;

    const validPassword = await bcrypt.compare(password, staffMember.password);

    if (!validPassword) {
      logError('STAFF CONTROLLER - LOGIN: Invalid password', username);
      return res.status(401).json({ message: 'Invalid username or password' });
    }

    const token = jwt.sign(
      {
        id: staffMember._id,
        username: staffMember?.username,
        permissions: staffMember?.permissions
      },
      process.env.JWT_SECRET,
      { expiresIn: '30d' }
    );

    staffMember.token = token;
    staffMember.lastLogin = new Date().toISOString();
    staffMember.updatedAt = new Date().toISOString();
    await dbStaff.put(staffMember);

    const cookieExpiration = new Date();
    cookieExpiration.setMonth(cookieExpiration.getMonth() + 1);

    res.cookie('_auth', token, {
      httpOnly: false,
      sameSite: 'Strict',
      expires: cookieExpiration,
      secure: process.env.NODE_ENV === 'production',
    });

    logInfo('STAFF CONTROLLER - LOGIN: Successful login', username);

    return res.status(200).json({
      message: 'Login Successful',
      id: staffMember._id,
      name: staffMember?.name || '',
      username: staffMember?.username || '',
      permissions: staffMember?.permissions,
      staffRole: staffMember?.staffRole || "receptionist",
      opdType: staffMember?.opdType || "",
      department: staffMember?.department || null,
      allowedOpds: Array.isArray(staffMember?.allowedOpds) ? staffMember.allowedOpds : [],
      defaultCategory: staffMember?.defaultCategory || null,
      token,
      expires: cookieExpiration
    });

  } catch (err) {
    logError('STAFF CONTROLLER - LOGIN: ', err.message);
    return res.status(500).json({ message: 'Internal Server Error' });
  }
};

const validateStaffToken = async (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader && authHeader.split(' ')[1];

  if (!token) {
    logError('STAFF VALIDATION: Missing token');
    return res.status(401).json({ message: 'Access token is missing or invalid' });
  }

  try {
    const decodedToken = jwt.verify(token, process.env.JWT_SECRET);
    logInfo('STAFF VALIDATION: Decoded token:', decodedToken);

    const staffMember = await dbStaff.query('staff/byUsername', {
      key: decodedToken.username,
      include_docs: true,
    });

    if (staffMember.rows.length === 0) {
      logError('STAFF VALIDATION: Invalid staff member', decodedToken.username);
      // 401 (not 403) so the client cleanly logs out and returns to the login screen.
      return res.status(401).json({ message: 'Your account is no longer available — please log in again.', code: 'SESSION_INVALID' });
    }

    const { password, token: storedToken, permissions, ...safeStaffInfo } = staffMember.rows[0].doc;

    // Permissions changed since this session's token was issued → the admin updated this user. Return
    // 401 so the client auto-logs-out and shows the login screen (instead of freezing on 403 errors).
    // The user logs back in and receives their NEW permissions.
    if (JSON.stringify(permissions) !== JSON.stringify(decodedToken.permissions)) {
      logError('STAFF VALIDATION: Permissions changed', decodedToken.username);
      return res.status(401).json({ message: 'Your access was updated by an administrator — please log in again.', code: 'PERMISSIONS_CHANGED' });
    }

    logInfo('STAFF VALIDATION: Successful validation for', safeStaffInfo.username);
    return res.status(200).json(safeStaffInfo);

  } catch (err) {
    logError('STAFF VALIDATION ERROR: ', err.message);

    if (err instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ message: 'Invalid token' });
    } else if (err instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ message: 'Token has expired' });
    } else {
      return res.status(500).json({ message: 'Internal server error' });
    }
  }
};

const editStaff = async (req, res) => {
  try {
    if (!canManageStaff(req)) {
      return res.status(403).json({ message: "You are not allowed to edit staff accounts" });
    }
    // Only the Super Admin can promote/keep a Medical Superintendent (staffRole "admin").
    if (req.user.role !== "admin" && req.body?.staffRole === "admin") {
      return res.status(403).json({ message: "Only the Super Admin can assign the Medical Superintendent role." });
    }

    const key = scopeKey(req);
    const staffId = req.params.id;

    // Fetch the existing staff member
    const result = await dbStaff.query("staff/byUserIdAndId", {
      key: [key, staffId],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Staff member not found" });
    }

    const staffMember = result.rows[0].doc;

    // Extract data from the request body
    const { name, cnic, contactNumber, username, password, salary, permissions, staffRole, department, defaultCategory, allowedOpds, opdType } = req.body;

    // Validate username, cnic, or contact number if being updated
    const conflictCheckKeys = [];
    if (username && username !== staffMember.username) {
      conflictCheckKeys.push(username);
    }
    if (cnic && cnic !== staffMember.cnic) {
      conflictCheckKeys.push(cnic);
    }
    if (contactNumber && contactNumber !== staffMember.contactNumber) {
      conflictCheckKeys.push(contactNumber);
    }

    if (conflictCheckKeys.length > 0) {
      const existingStaff = await dbStaff.query("staff/byUsernameCnicAndContactNumber", {
        keys: conflictCheckKeys,
      });

      const conflict = existingStaff.rows.find(
        (row) => row.id !== staffMember._id
      );

      if (conflict) {
        logError(
          "STAFF CONTROLLER - UPDATE STAFF MEMBER: CNIC, Username or Contact Number already exists",
          conflict.id
        );
        return res.status(400).json({
          message: "CNIC, Username, or Contact Number already exists",
        });
      }
    }

    // Hash password if provided
    const updatedPassword = password
      ? await bcrypt.hash(password, 10)
      : staffMember.password;

    // Construct the updated staff member object
    const updatedStaffMember = {
      ...staffMember,
      name: name || staffMember.name,
      cnic: cnic || staffMember.cnic,
      contactNumber: contactNumber || staffMember.contactNumber,
      username: username || staffMember.username,
      password: updatedPassword,
      salary: salary || staffMember.salary,
      permissions: permissions || staffMember.permissions,
      staffRole: staffRole || staffMember.staffRole || "receptionist",
      opdType: opdType !== undefined ? (opdType || "") : (staffMember.opdType || ""),
      department: department !== undefined ? department : (staffMember.department || null),
      allowedOpds: allowedOpds !== undefined ? (Array.isArray(allowedOpds) ? allowedOpds : []) : (staffMember.allowedOpds || []),
      defaultCategory: defaultCategory !== undefined ? defaultCategory : (staffMember.defaultCategory || null),
      _rev: staffMember._rev,
      updatedAt: new Date().toISOString(),
    };

    // Save the updated staff member to the database
    await dbStaff.put(updatedStaffMember);
    eventBus.broadcast("staff");

    res.status(200).json({
      message: "Staff member updated successfully",
      updatedStaffMember: {
        id: staffId,
        name: updatedStaffMember.name,
        username: updatedStaffMember.username,
        cnic: updatedStaffMember.cnic,
        contactNumber: updatedStaffMember.contactNumber,
        salary: updatedStaffMember.salary,
        permissions: updatedStaffMember.permissions,
      },
    });
  } catch (err) {
    logError("STAFF CONTROLLER - EDIT STAFF: ", err.message);
    console.error(err.message);
    res
      .status(500)
      .json({ message: "Error editing staff details", error: err.message });
  }
};

const deleteStaffMember = async (req, res) => {
  try {
    if (!canManageStaff(req)) {
      return res.status(403).json({ message: "You are not allowed to delete staff accounts" });
    }

    if (!req.params.id) {
      return res.status(400).json({ message: "Invalid staff member ID" });
    }
    const result = await dbStaff.query("staff/byUserIdAndId", {
      key: [scopeKey(req), req.params.id],
      include_docs: true,
    });

    if (result.rows.length === 0) {
      return res.status(404).json({ message: "Staff member not found" });
    }

    let staffMember = result.rows[0].doc;

    // Only the Super Admin can remove a Medical Superintendent account.
    if (req.user.role !== "admin" && staffMember.staffRole === "admin") {
      return res.status(403).json({ message: "Only the Super Admin can delete a Medical Superintendent account." });
    }

    await dbStaff.remove(staffMember._id, staffMember._rev);

    eventBus.broadcast("staff");
    res.json({ message: "Staff member deleted successfully" });
  } catch (err) {
    console.error("Error deleting staff member:", err);
    logError("STAFF CONTROLLER - DELETE STAFF:", err);
    res.status(500).json({
      message: "An internal error occurred while deleting the staff member. Please try again later.",
    });
  }
};

/**
 * Get all registered users for this clinic (Admin + Staff under adminId)
 * - Uses staff/byAdminId to fetch staff
 * - Synthesizes the admin user from req.user
 * - Returns safe fields only
 */
const getAllRegisteredUsers = async (req, res) => {
  try {
    const adminScopeId =
      req.user?.role === "admin" ? req.user._id : req.user.adminId;

    if (!adminScopeId) {
      return res.status(400).json({ message: "Missing admin scope." });
    }

    // 1) Fetch staff (docs) for this admin
    const staffResult = await dbStaff.query("staff/byAdminId", {
      key: adminScopeId,
      include_docs: true,
    });

    // 2) Project staff to safe shape
    const staff = (staffResult.rows || [])
      .map((r) => r.doc)
      .filter(Boolean)
      .map((u) => ({
        _id: u._id,
        adminId: u.adminId || adminScopeId,
        name: u.name || u.username || "Unknown",
        username: u.username || "",
        role: "staff",
        permissions: u.permissions || {},
        createdAt: u.createdAt,
        updatedAt: u.updatedAt,
      }));

    // 3) Build synthetic admin user (safe fields only)
    //    If caller is admin, we can use their name; otherwise fallback to generic.
    const adminUser =
      req.user?.role === "admin"
        ? {
          _id: req.user._id,
          adminId: req.user._id,
          name: req.user.name || req.user.username || "Admin",
          username: req.user.username || "",
          role: "admin",
          permissions: req.user.permissions || {},
          createdAt: req.user.createdAt,
          updatedAt: req.user.updatedAt,
        }
        : {
          _id: adminScopeId,
          adminId: adminScopeId,
          name: "Admin",
          username: "",
          role: "admin",
          permissions: {},
        };

    // 4) Merge (ensure no duplicate _id)
    const seen = new Set();
    const users = [adminUser, ...staff].filter((u) => {
      if (seen.has(u._id)) return false;
      seen.add(u._id);
      return true;
    });

    // 5) Sort by name, keep admin first
    const [admin, ...rest] = users;
    const sorted = [
      admin,
      ...rest.sort((a, b) => (a.name || "").localeCompare(b.name || "")),
    ];

    return res.status(200).json({ users: sorted, count: sorted.length });
  } catch (err) {
    console.error("STAFF CONTROLLER - GET ALL REGISTERED USERS:", err);
    logError("STAFF CONTROLLER - GET ALL REGISTERED USERS:", err?.message || err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};



/**
 * Change the logged-in staff member's OWN password (self-service). Verifies the current password.
 */
const changeStaffPassword = async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Current and new password are required" });
    }
    if (`${newPassword}`.length < 6) {
      return res.status(400).json({ message: "New password must be at least 6 characters long" });
    }

    const found = await dbStaff.query("staff/byUsername", { key: req.user.username, include_docs: true });
    if (found.rows.length === 0) return res.status(404).json({ message: "Account not found" });
    const staffMember = found.rows[0].doc;

    const ok = await bcrypt.compare(currentPassword, staffMember.password);
    if (!ok) return res.status(400).json({ message: "Current password is incorrect" });

    staffMember.password = await bcrypt.hash(newPassword, 10);
    staffMember.updatedAt = new Date().toISOString();
    await dbStaff.put(staffMember);
    return res.status(200).json({ message: "Password changed successfully" });
  } catch (err) {
    logError("STAFF CONTROLLER - CHANGE PASSWORD: ", err.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  createStaffMember,
  getStaffMembers,
  getAllRegisteredUsers,
  staffLogin,
  validateStaffToken,
  deleteStaffMember,
  editStaff,
  changeStaffPassword,
};
