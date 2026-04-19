// src/lib/logger.explained.js
// This file is a fully commented version of logger.js, explaining every line and block.

const pino = require("pino"); // Import the pino logging library

// Create a logger instance with configuration
const logger = pino({
  level: process.env.LOG_LEVEL || "info", // Set log level from env or default to 'info'
  // Use pretty print in development, JSON in production
  transport:
    process.env.NODE_ENV !== "production"
      ? {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "HH:MM:ss",
            ignore: "pid,hostname",
          },
        }
      : undefined,
  base: {
    pid: process.pid, // Process ID
    env: process.env.NODE_ENV, // Environment (dev/prod)
    instance: process.env.INSTANCE_ID || "unknown", // Instance ID for clustering
  },
  // Redact sensitive fields from logs
  redact: {
    paths: [
      "req.headers.authorization",
      "req.body.password",
      "*.passwordHash",
      "*.token",
    ],
    censor: "[REDACTED]",
  },
  // Use standard serializers for errors, requests, and responses
  serializers: {
    err: pino.stdSerializers.err,
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
  },
});

module.exports = logger; // Export the logger instance
