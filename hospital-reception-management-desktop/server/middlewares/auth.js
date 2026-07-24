require("dotenv").config();
const axios = require("axios");
const jwt = require("jsonwebtoken");
const { logError, logWarning, logInfo } = require("../utils/logger");

const authenticateToken = async (req, res, next) => {
  const publicPaths = ["/admin/register", "/admin/login", "/staff/login", "/public/hospital", "/sync-progress" ];
  const validationPath = ["/staff/validate", "/admin/validate"];

  if (publicPaths.includes(req.path) || validationPath.includes(req.path)) {
    return next();
  }

  const authHeader = req.headers["authorization"];

  if (!authHeader || !authHeader.startsWith("Bearer ")) {
    return res.status(401).json({ message: "Bearer token is required." });
  }
  const token = authHeader.split(" ")[1];

  if (!token || token.trim() === "") {
    return res
      .status(401)
      .json({ message: "Auth token is missing or invalid" });
  }

  try {
    const decodedToken = jwt.verify(token, process.env.JWT_SECRET);

    if (!decodedToken) {
      logWarning("AUTH MIDDLEWARE: Invalid token");
      return res.status(401).json({ message: "Invalid token" });
    }
    const userRole = decodedToken.role;
    logInfo(`AUTH MIDDLEWARE: ${userRole}`);

    const validationEndPoint =
      userRole === "admin"
        ? `${process.env.SERVER}/admin/validate`
        : `${process.env.SERVER}/staff/validate`;


    const res = await axios.get(validationEndPoint, {
      headers: {
        Authorization: `Bearer ${token}`,
        timeout: 10000,
      },  
    });

    if (res.status === 200) {
      req.user = res.data;
      // Mark this device as logged-in for the LAN monitor. `userRole === "admin"` (from the JWT) is the
      // Super Admin; staff carry a staffRole (admin = Medical Supt., accountant, receptionist).
      try {
        const monitorRole = userRole === "admin" ? "superadmin" : (req.user?.staffRole || "staff");
        require("../utils/systemState").recordDevice(req._deviceIp, {
          authenticated: true,
          user: req.user?.username || req.user?.email || "",
          role: monitorRole,
        });
      } catch (e) { /* ignore */ }
      logInfo("AUTH MIDDLEWARE: Token validation successfull.");
      return next();
    } else {
      logError("AUTH MIDDLEWARE: Token validation failed.");
      throw new Error("Token validation failed");
    }
  } catch (error) {
    logError(error.message);
    console.error("Error validating token:", {
      message: error.message,
      status: error.response ? error.response.status : null,
      response: error.response ? error.response.data : null,
    });

    // Propagate the REAL auth status so the client can react correctly. A stale/expired/mismatched
    // token must surface as 401 (frontend then redirects to login) — NOT as a confusing 500.
    // Only a genuinely unexpected failure (e.g. the validation endpoint unreachable) is a 500.
    const status = error.response && error.response.status;
    if (status === 401 || error instanceof jwt.JsonWebTokenError || error instanceof jwt.TokenExpiredError) {
      return res.status(401).json({
        message: (error.response && error.response.data && error.response.data.message) ||
          "Your session is no longer valid — please log in again.",
        code: "SESSION_INVALID",
      });
    }
    if (status === 403) {
      return res.status(403).json({ message: "Forbidden access" });
    }

    return res.status(500).json({ message: "Internal Server Error" });
  }
};

module.exports = {
  authenticateToken,
};
