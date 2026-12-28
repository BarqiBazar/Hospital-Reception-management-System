const path = require("path");
const fs = require("fs");
const os = require("os");
const winston = require("winston");
require("winston-daily-rotate-file");

// Set platform-specific log path
let logsPath;
if (process.platform === "win32") {
  logsPath = path.join(process.env.APPDATA, "hospital-reception-management-system-client", "client", "logs");
} else {
  logsPath = path.join(os.homedir(), ".hospital-reception-management-system-client", "client", "logs");
}

// Ensure logs directory exists
if (!fs.existsSync(logsPath)) {
  fs.mkdirSync(logsPath, { recursive: true });
}

const dailyLogsRotateTransport = new winston.transports.DailyRotateFile({
  filename: path.join(logsPath, "application-%DATE%.log"),
  datePattern: "DD-MM-YYYY",
  zippedArchive: true,
  maxSize: "20m",
  maxFiles: "14d",
});

/**
 * Generic function to log logs
 */
const logger = winston.createLogger({
  level: "info",
  format: winston.format.combine(
    winston.format.timestamp(),
    winston.format.printf(({ timestamp, level, message }) => {
      return `${timestamp} [${level}]: ${message}`;
    })
  ),
  transports: [dailyLogsRotateTransport],
});

/**
 * Function to log information/message in log file.
 * @param {*} message
 */
const logInfo = (message) => {
  logger.info(message);
};

/**
 * Function to log warnings in log file
 * @param {*} message
 */
const logWarning = (message) => {
  logger.warn(message);
};

/**
 * Function to log errors to log file
 * @param {*} message
 */
const logError = (message) => {
  logger.error(message);
};

module.exports = {
  logInfo,
  logError,
  logWarning,
};
