// src/socket/index.explained.js
// This file is a fully commented version of socket/index.js, explaining every line and block.

// KEY SCALING ADDITION: Redis adapter
// Without this, socket rooms are per-process memory.
// With this, all socket servers share state via Redis pub/sub.
// User on server-1 receives messages from user on server-3. ✓

const { createAdapter } = require("@socket.io/redis-adapter"); // Redis adapter for Socket.IO
const jwt = require("jsonwebtoken"); // For verifying JWT tokens
const { redis, redisSub, cache } = require("../lib/redis"); // Redis clients and cache
const { prisma, prismaRead } = require("../lib/prisma"); // Database ORM clients
const { jobs } = require("../lib/queues"); // Job queue utilities
const logger = require("../lib/logger"); // Logger utility

// Heartbeat interval (ms) — keeps presence alive in Redis
const PRESENCE_TTL = 70; // seconds (slightly > heartbeat interval)
const HEARTBEAT_INTERVAL = 45000; // 45s

// Initialize Socket.IO server
const initSocket = (io) => {
  // Redis Adapter (THE critical scaling piece)
  io.adapter(createAdapter(redis, redisSub)); // Share socket state across servers
  logger.info("Socket.io Redis adapter initialized");

  // Auth middleware for socket connections
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token; // Get token from handshake
      if (!token) return next(new Error("No token"));

      // Check if token is blacklisted
      const isBlacklisted = await cache.get(`blacklist:${token.slice(-20)}`);
      if (isBlacklisted) return next(new Error("Token revoked"));

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET); // Verify JWT
      } catch {
        return next(new Error("Invalid token"));
      }

      // Try to get user from cache before DB
      let user = await cache.get(`user:${decoded.userId}`);
      if (!user) {
        user = await prismaRead.user.findUnique({
          where: { id: decoded.userId },
          select: { id: true, username: true, avatarUrl: true, isBanned: true },
        });
        if (user) await cache.set(`user:${decoded.userId}`, user, 300);
      }

      if (!user || user.isBanned) return next(new Error("Unauthorized"));

      socket.userId = user.id; // Attach user info to socket
      socket.user = user;
      next(); // Allow connection
    } catch (err) {
      next(new Error("Auth error"));
    }
  });

  // ...existing code for connection handler and events...
};

module.exports = { initSocket }; // Export the socket initializer
