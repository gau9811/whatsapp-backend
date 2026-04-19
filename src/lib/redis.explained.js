// src/lib/redis.explained.js
// This file is a fully commented version of redis.js, explaining every line and block.

const { Redis } = require("ioredis"); // Import ioredis for Redis client
const logger = require("./logger"); // Logger utility

// Redis connection configuration
const redisConfig = {
  host: process.env.REDIS_HOST || "localhost", // Redis host
  port: parseInt(process.env.REDIS_PORT) || 6379, // Redis port
  password: process.env.REDIS_PASSWORD, // Redis password (optional)
  maxRetriesPerRequest: 3, // Retry up to 3 times per request
  retryStrategy: (times) => {
    // Custom retry strategy
    if (times > 10) {
      logger.error("Redis connection failed after 10 retries");
      return null; // Stop retrying after 10 attempts
    }
    return Math.min(times * 100, 3000); // Exponential backoff
  },
  reconnectOnError: (err) => {
    // Reconnect on certain errors
    const targetErrors = ["READONLY", "ECONNRESET"];
    return targetErrors.some((e) => err.message.includes(e));
  },
  lazyConnect: false, // Connect immediately
  enableReadyCheck: true, // Check if Redis is ready before using
  keepAlive: 30000, // TCP keepalive
};

// Main Redis client for general cache operations
const redis = new Redis(redisConfig);

// Separate Redis client for pub/sub (cannot be shared with regular commands)
const redisSub = new Redis(redisConfig);

// Separate Redis client for BullMQ (job queues)
const redisBull = new Redis({ ...redisConfig, maxRetriesPerRequest: null });

// Log connection events
redis.on("connect", () => logger.info("Redis connected"));
redis.on("error", (err) => logger.error({ err }, "Redis error"));
redis.on("reconnecting", () => logger.warn("Redis reconnecting..."));

// Prefix for all cache keys
const CACHE_PREFIX = "wa:";

// Cache helper functions
const cache = {
  // Get a value from cache and parse as JSON
  async get(key) {
    try {
      const val = await redis.get(CACHE_PREFIX + key);
      return val ? JSON.parse(val) : null;
    } catch (err) {
      logger.warn({ err, key }, "Cache get failed");
      return null;
    }
  },
  // Set a value in cache with TTL (seconds)
  async set(key, value, ttlSeconds = 300) {
    try {
      await redis.setex(CACHE_PREFIX + key, ttlSeconds, JSON.stringify(value));
    } catch (err) {
      logger.warn({ err, key }, "Cache set failed");
    }
  },
  // ...existing code for other helpers...
};

module.exports = { redis, redisSub, redisBull, cache }; // Export clients and cache helpers
