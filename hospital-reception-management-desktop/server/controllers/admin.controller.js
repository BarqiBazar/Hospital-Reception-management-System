const { v4: uuid } = require("uuid");
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { dbAdmin } = require("../db/config");
const { logError, logInfo } = require("../utils/logger");

// The socket's own address, never X-Forwarded-For: a header can say anything.
const isThisComputer = (req) => ["127.0.0.1", "::1", "::ffff:127.0.0.1"].includes(req.socket?.remoteAddress);

const anyAdminExists = async () =>
  (await dbAdmin.allDocs()).rows.some((r) => !r.id.startsWith("_design/"));

/**
 * Create the FIRST administrator, from the server computer only. Accounts are normally created at first start
 * (utils/bootstrap), so on a working hospital this always refuses. It has no login in front of it, and an
 * administrator can download and restore the whole database.
 * @param {import('express').Request} req
 * @param {import('express').Response} res
 * @returns {Promise<void>}
 */
const registerAdmin = async (req, res) => {
  const { name, email, password } = req.body;

  try {
    if (!isThisComputer(req) || await anyAdminExists()) {
      logError("ADMIN CONTROLLER - REGISTER ADMIN: refused", req.socket?.remoteAddress || "unknown address");
      return res.status(403).json({ message: "Registration is closed." });
    }
  } catch (err) {
    logError("ADMIN CONTROLLER - REGISTER ADMIN: ", err.message);
    return res.status(500).json({ message: "Internal Server Error" });
  }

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

    // MORE THAN ONE DEVICE MAY BE SIGNED IN.
    //
    // Only the newest token used to be stored, and validation demanded an exact match — so signing in
    // anywhere silently threw every other session back to the login screen. On a LAN where the server
    // station and a desk can both be open under the same account, that reads as a random logout.
    // A short list of live tokens is kept instead; the oldest drops off once the limit is reached.
    const MAX_SESSIONS = 5;
    const liveTokens = [token, ...(Array.isArray(admin.tokens) ? admin.tokens : [admin.token])]
      .filter(Boolean)
      .filter((t, i, arr) => arr.indexOf(t) === i)
      .slice(0, MAX_SESSIONS);

    const updatedAdmin = {
      ...admin,
      token,          // the most recent session, kept for anything that still reads a single token
      tokens: liveTokens,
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
/**
 * Resolve a Super Admin token to their account — the SAME checks /admin/validate performs, callable
 * in-process.
 *
 * The auth middleware used to do this over HTTP, asking the server to validate against itself on every
 * single authenticated request. That put a whole round trip (plus a 10s timeout) in front of every
 * query, and under load — several desks, open SSE streams, a heavy report — those self-calls contend
 * for sockets and start timing out, which surfaces as a spurious 401 and bounces the user to the login
 * screen mid-session.
 *
 * @returns {{status: number, message?: string, user?: object}}
 */
const resolveAdminFromToken = async (token) => {
  if (!token) return { status: 401, message: 'Access token is missing or invalid' };

  let decodedToken;
  try {
    decodedToken = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err) {
    // TokenExpiredError extends JsonWebTokenError, so it has to be tested first.
    if (err instanceof jwt.TokenExpiredError) return { status: 401, message: 'Token has expired' };
    if (err instanceof jwt.JsonWebTokenError) return { status: 401, message: 'Invalid token' };
    return { status: 500, message: 'Internal server error' };
  }

  const admin = await dbAdmin.query('admin/byEmail', {
    key: `${decodedToken.email || ''}`.toLowerCase(),
    include_docs: true,
  });
  if (admin.rows.length === 0) return { status: 403, message: 'Invalid user' };

  const adminDoc = admin.rows[0].doc;
  // Any of the account's live sessions is valid (see loginAdmin). `token` alone is the fallback for
  // accounts that signed in before multiple sessions were allowed.
  const live = Array.isArray(adminDoc.tokens) && adminDoc.tokens.length ? adminDoc.tokens : [adminDoc.token];
  if (!live.includes(token)) return { status: 401, message: 'Invalid token' };

  const { password, token: storedToken, ...safeAdminInfo } = adminDoc;
  return { status: 200, user: safeAdminInfo };
};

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
    
    const liveTokens = Array.isArray(adminDoc.tokens) && adminDoc.tokens.length ? adminDoc.tokens : [adminDoc.token];
    if (!liveTokens.includes(token)) {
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
  resolveAdminFromToken,
  changeAdminPassword,
  updateAdminAccount,
};