/**
 * @module ServerSetup
 * @version 1.0.1
 * 
 * @description
 * This module sets up and manages the server for the application. It determines the base path 
 * depending on the environment (Electron or standalone), loads environment variables, adjusts 
 * require paths for production, and sets up routes, middleware, and server lifecycle methods.
 */

const path = require('path');
const fs = require('fs');
const os = require('os');
const { execSync } = require('child_process');

// Derive the primary MAC from Node's built-in `os` (no external package — the previous `macaddress`
// dependency failed to load inside the packaged app and crashed startup). Returns "" if none found.
const getPrimaryMac = () => {
  try {
    const ifaces = os.networkInterfaces();
    for (const list of Object.values(ifaces)) {
      for (const ni of list || []) {
        if (ni && !ni.internal && ni.mac && ni.mac !== '00:00:00:00:00:00') return ni.mac;
      }
    }
  } catch (_) { /* ignore */ }
  return '';
};

let electronApp;
try {
  const electron = require('electron');
  electronApp = electron.app || electron.remote.app;
} catch (e) {
  console.log('Electron app not available, running in standalone mode');
}

const basePath = electronApp && electronApp.isPackaged
  ? path.join(process.resourcesPath, 'app', 'server')
  : __dirname;

const envPath = path.join(basePath, '.env');
console.log(`Loading .env file from: ${envPath}`);
if (fs.existsSync(envPath)) {
  require('dotenv').config({ path: envPath });
  console.log('.env file loaded successfully');
} else {
  console.log('.env file not found, using default environment variables');
}

const requireFromBase = (modulePath) => {
  return require(path.join(basePath, modulePath));
};

const express = require('express');
const http = require('http');
const { authenticateToken } = requireFromBase('./middlewares/auth');
const { setupDesignDocs } = requireFromBase('./utils/setupDesignDocs');
const systemState = requireFromBase('./utils/systemState');
const security = requireFromBase('./utils/security');
const backup = requireFromBase('./utils/backup');
const app = express();

// Ensure a strong JWT secret exists before any token is signed/verified.
security.ensureJwtSecret();

const PORT = process.env.PORT || 8100;
let server;

const killProcessOnPort = (port) => {
  try {
    // Get the PID of the process using the port
    const result = execSync(`netstat -ano | findstr :${port}`).toString().trim();
    const lines = result.split('\n');
    if (lines.length > 0) {
      const pid = lines[0].trim().split(/\s+/).pop();
      console.log(`Killing process on port ${port} (PID: ${pid})`);

      // Kill the process by PID
      execSync(`taskkill /PID ${pid} /F`);
      console.log(`Process on port ${port} killed successfully`);
    }
  } catch (error) {
    if (error.message.includes('findstr')) {
      console.log(`No process running on port ${port}`);
    } else {
      console.error(`Error killing process on port ${port}: ${error.message}`);
    }
  }
};

app.use(security.securityHeaders);
app.use(express.json({ limit: '5mb' }));
app.use(express.urlencoded({ limit: '5mb', extended: true }));

// LAN device monitor + access control (Super Admin). Runs before auth so blocked devices are
// rejected outright and every device (logged in or not) is registered.
app.use((req, res, next) => {
  const ip = req.headers['x-forwarded-for'] || req.socket?.remoteAddress || req.ip || '';
  req._deviceIp = ip;
  if (systemState.isBlocked(ip)) {
    return res.status(403).json({ message: 'This device has been restricted by the administrator.' });
  }
  systemState.recordDevice(ip, { mac: req.headers['x-device-mac'] });
  next();
});

// Brute-force protection on the login endpoints (per-IP failed-attempt lockout).
const loginLimiter = security.createLoginLimiter();
app.use('/admin/login', loginLimiter);
app.use('/staff/login', loginLimiter);

app.use(authenticateToken);

app.get('/', (req, res) => {
  console.log(req.user.permissions);
  res.json({ message: 'Hello world' });
});

// get mac for client (built-in os; never throws / crashes the app)
app.get('/get-mac', (req, res) => {
  res.status(200).json({ macAddress: getPrimaryMac() });
});

const routes = [
  './routes/staff.routes',
  './routes/admin.routes',
  './routes/appointment.routes',
  './routes/patient.routes',
  './routes/settings.routes',
  './routes/transaction.routes',
  './routes/expense.routes',
  './routes/expensecategory.routes',
  './routes/reports.routes',
  './routes/doctor.routes',
  // Government-hospital configuration routes (Phase 3)
  './routes/opd.routes',
  './routes/visitcategory.routes',
  './routes/labtest.routes',
  './routes/procedure.routes',
  // Location hierarchy (Phase 4)
  './routes/location.routes',
  // Revenue reporting + reconciliation (Phase 10)
  './routes/feereport.routes',
  './routes/closing.routes',
  './routes/staffoverview.routes',
  // System administration: backup/restore/info (Phase 11)
  './routes/system.routes',
  // Public (no-auth) hospital identity for the login screen
  './routes/public.routes',
];

routes.forEach(route => app.use('/', requireFromBase(route)));

async function startServer() {
  console.log('Starting server...');

  try {
    console.log('Setting up design docs...');
    await setupDesignDocs();
    console.log('Design docs setup complete');

    server = http.createServer(app);
    return new Promise((resolve, reject) => {
      server.listen(PORT, () => {
        console.log(`Server is running on http://localhost:${PORT}`);
        // Post-start hardening/ops: warn about default credentials, begin scheduled backups.
        try { security.runStartupAudit(); } catch (e) { console.error('Startup audit failed:', e.message); }
        try { backup.startBackupScheduler(); } catch (e) { console.error('Backup scheduler failed to start:', e.message); }
        resolve();
      });
      server.on('error', (error) => {
        console.error(`Server failed to start: ${error.message}`);
        reject(error);
      });
    });
  } catch (error) {
    console.error(`Error starting server: ${error.message}`);
    console.error(error.stack);
    throw error;
  }
}

function stopServer(killProcess = false) {
  return new Promise((resolve, reject) => {
    if (server) {
      console.log('Shutting down server...');
      server.close((err) => {
        if (err) {
          console.error(`Error closing server: ${err.message}`);
          reject(err);
        } else {
          console.log('Server shut down successfully');
          if (killProcess) {
            killProcessOnPort(PORT);
          }
          resolve();
        }
      });
    } else {
      console.log('No server instance to stop');
      resolve();
    }
  });
}

module.exports = { startServer, stopServer };