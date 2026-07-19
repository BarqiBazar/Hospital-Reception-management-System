const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { dbAdmin } = require("../db/config");
const { logError, logInfo } = require("../utils/logger");

/**
 * Function to create admin staff members
 * @param {import('express').Request} req 
 * @param {import('express').Response} res 
 * @returns {Promise<void>}
 */
const registerAdmin = async (req, res) => {
  const { name, email, password } = req.body;

  if (!name?.trim() || !email?.trim() || !password?.trim()) {
    return res.status(400).json({ message: "All fields are required" });
  }

  const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
  if (!emailRegex.test(email)) {
    return res.status(400).json({ message: "Invalid email format" });
  }

  try {
    const existingAdmin = await dbAdmin.query("admin/byEmail", {
      key: email.toLowerCase(), 
      include_docs: true
    });

    if (existingAdmin.rows.length > 0) {
      logError(
        "ADMIN CONTROLLER - REGISTER ADMIN: email already exists",
        email 
      );
      return res.status(400).json({ message: "Email already exists" });
    }

    if (password.length < 8) {
      return res.status(400).json({ message: "Password must be at least 8 characters long" });
    }

    const hashedPassword = await bcrypt.hash(password, 10);

    const newAdmin = {
      _id: uuid(),
      name: name.trim(),
      email: email.toLowerCase().trim(),
      password: hashedPassword,
      role: 'admin',
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    await dbAdmin.put(newAdmin);

    logInfo(
      "ADMIN CONTROLLER - CREATE ADMIN: Admin created successfully",
      email 
    );
    
    return res.status(201).json({ message: "Registration successful" }); 
  } catch (err) {
    logError("ADMIN CONTROLLER - REGISTER ADMIN: ", err.message);
    console.error(err);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * Function to log in admin staff member
 * @param {import('express').Request} req 
 * @param {import('express').Response} res 
 * @returns {Promise<void>}
 */
const loginAdmin = async (req, res) => {
  const { email, password } = req.body;

  if (!email?.trim() || !password?.trim()) {
    return res.status(400).json({ message: "Email and password are required" });
  }

  try {
    const existingAdmin = await dbAdmin.query('admin/byEmail', { 
      key: email.toLowerCase(),
      include_docs: true
    });

    if (existingAdmin.rows.length === 0) {
      logError('ADMIN CONTROLLER - LOGIN: Invalid email', email);
      return res.status(401).json({ message: "Invalid email or password" });
    }

    const admin = existingAdmin.rows[0].doc;

    const validPassword = await bcrypt.compare(password, admin.password);

    if (!validPassword) {
      logError('ADMIN CONTROLLER - LOGIN: Invalid password', email);
      return res.status(401).json({ message: 'Invalid email or password' });
    }

    const token = jwt.sign(
      {
        id: admin._id,
        email: admin.email,
        role: admin.role
      },
      process.env.JWT_SECRET,
      { 
        expiresIn: '30d',
        algorithm: 'HS256' 
      }
    );

    const updatedAdmin = {
      ...admin,
      token,
      updatedAt: new Date().toISOString()
    };
    
    await dbAdmin.put(updatedAdmin);

    const cookieExpiration = new Date();
    cookieExpiration.setMonth(cookieExpiration.getMonth() + 1);

    res.cookie('_auth', token, {
      httpOnly: true, 
      sameSite: 'Strict',
      expires: cookieExpiration,
      secure: process.env.NODE_ENV === 'production',
      path: '/'
    });

    logInfo('ADMIN CONTROLLER - LOGIN: Successful login', email);

    return res.status(200).json({
      message: 'Login Successful',
      id: admin._id,
      name: admin.name || '',
      email: admin.email || '',
      role: admin.role,
      isSuperAdmin: !!admin.isSuperAdmin,
      token,
      expires: cookieExpiration
    });

  } catch (err) {
    logError('ADMIN CONTROLLER - LOGIN: ', err.message);
    return res.status(500).json({ message: 'Internal Server Error' });
  }
};

/**
 * Function to validate admin token
 * @param {import('express').Request} req 
 * @param {import('express').Response} res 
 * @returns {Promise<void>}
 */
const validateAdminToken = async (req, res) => {
  const authHeader = req.headers['authorization'];
  const token = authHeader?.split(' ')[1]; 

  if (!token) {
    logError('ADMIN VALIDATION: Missing token');
    return res.status(401).json({ message: 'Access token is missing or invalid' });
  }

  try {
    const decodedToken = jwt.verify(token, process.env.JWT_SECRET, {
      algorithms: ['HS256'] 
    });
    
    logInfo('ADMIN VALIDATION: Decoded token:', decodedToken);

    const admin = await dbAdmin.query('admin/byEmail', {
      key: decodedToken.email.toLowerCase(),
      include_docs: true,
    });

    if (admin.rows.length === 0) {
      logError('ADMIN VALIDATION: Invalid user', decodedToken.email);
      return res.status(403).json({ message: 'Invalid user' });
    }

    const adminDoc = admin.rows[0].doc;
    
    if (adminDoc.token !== token) {
      logError('ADMIN VALIDATION: Token mismatch', decodedToken.email);
      return res.status(401).json({ message: 'Invalid token' });
    }

    const { password, token: storedToken, ...safeAdminInfo } = adminDoc; 

    logInfo('ADMIN VALIDATION: Successful validation for', safeAdminInfo.email);
    return res.status(200).json(safeAdminInfo);

  } catch (err) {
    logError('ADMIN VALIDATION ERROR: ', err.message);

    if (err instanceof jwt.JsonWebTokenError) {
      return res.status(401).json({ message: 'Invalid token' });
    } else if (err instanceof jwt.TokenExpiredError) {
      return res.status(401).json({ message: 'Token has expired' });
    } else {
      return res.status(500).json({ message: 'Internal server error' });
    }
  }
};

/**
 * Change the logged-in admin's OWN password (self-service). Verifies the current password first.
 */
const changeAdminPassword = async (req, res) => {
  try {
    if (req.user.role !== "admin") return res.status(403).json({ message: "Not allowed" });
    const { currentPassword, newPassword } = req.body;
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ message: "Current and new password are required" });
    }
    if (`${newPassword}`.length < 8) {
      return res.status(400).json({ message: "New password must be at least 8 characters long" });
    }

    const admin = await dbAdmin.get(req.user._id);
    const ok = await bcrypt.compare(currentPassword, admin.password);
    if (!ok) return res.status(400).json({ message: "Current password is incorrect" });

    admin.password = await bcrypt.hash(newPassword, 10);
    admin.updatedAt = new Date().toISOString();
    await dbAdmin.put(admin);
    return res.status(200).json({ message: "Password changed successfully" });
  } catch (err) {
    logError("ADMIN CONTROLLER - CHANGE PASSWORD: ", err.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

/**
 * Super Admin edits their OWN account (name, email, optional password). Changing the email invalidates
 * the current token (it carries the email), so the client is told to re-login via `emailChanged`.
 */
const updateAdminAccount = async (req, res) => {
  try {
    if (req.user.role !== "admin") return res.status(403).json({ message: "Not allowed" });
    const { name, email, password } = req.body;

    const admin = await dbAdmin.get(req.user._id);
    const prevEmail = admin.email;

    if (email && email.toLowerCase() !== admin.email) {
      const emailRegex = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
      if (!emailRegex.test(email)) return res.status(400).json({ message: "Invalid email format" });
      const existing = await dbAdmin.query("admin/byEmail", { key: email.toLowerCase(), include_docs: true });
      if (existing.rows.some((r) => r.id !== admin._id)) {
        return res.status(400).json({ message: "Email already in use" });
      }
      admin.email = email.toLowerCase().trim();
    }
    if (typeof name === "string" && name.trim()) admin.name = name.trim();
    if (password) {
      if (`${password}`.length < 8) return res.status(400).json({ message: "Password must be at least 8 characters long" });
      admin.password = await bcrypt.hash(password, 10);
    }
    admin.updatedAt = new Date().toISOString();
    await dbAdmin.put(admin);

    return res.status(200).json({
      message: "Account updated successfully",
      emailChanged: admin.email !== prevEmail,
      name: admin.name,
      email: admin.email,
    });
  } catch (err) {
    logError("ADMIN CONTROLLER - UPDATE ACCOUNT: ", err.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  registerAdmin,
  loginAdmin,
  validateAdminToken,
  changeAdminPassword,
  updateAdminAccount,
};