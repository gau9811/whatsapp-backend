// src/middleware/rateLimiter.js
const rateLimit = require('express-rate-limit');
const slowDown = require('express-slow-down');
const { redis } = require('../lib/redis');
const logger = require('../lib/logger');

// ── Redis-backed store for distributed rate limiting ──────────
// Works across ALL server instances (not in-memory per process)
class RedisStore {
  constructor(prefix = 'rl:') {
    this.prefix = prefix;
    this.client = redis;
  }

  async increment(key) {
    const redisKey = this.prefix + key;
    const pipeline = this.client.pipeline();
    pipeline.incr(redisKey);
    pipeline.pttl(redisKey);
    const [[, totalHits], [, msBeforeExpiry]] = await pipeline.exec();
    return {
      totalHits,
      resetTime: msBeforeExpiry > 0 ? new Date(Date.now() + msBeforeExpiry) : undefined,
    };
  }

  async decrement(key) {
    await this.client.decr(this.prefix + key);
  }

  async resetKey(key) {
    await this.client.del(this.prefix + key);
  }

  init(options) {
    // Set TTL on first hit
    const originalIncrement = this.increment.bind(this);
    this.increment = async (key) => {
      const result = await originalIncrement(key);
      if (result.totalHits === 1) {
        await this.client.pexpire(this.prefix + key, options.windowMs);
      }
      return result;
    };
  }
}

// ── Rate limit configs ────────────────────────────────────────

// Auth endpoints: very strict (prevent brute force)
const authLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,    // 15 minutes
  max: parseInt(process.env.RATE_LIMIT_AUTH_MAX) || 10,
  store: new RedisStore('rl:auth:'),
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many login attempts. Please wait 15 minutes.' },
  skip: (req) => process.env.NODE_ENV === 'test',
  handler: (req, res, next, options) => {
    logger.warn({ ip: req.ip, path: req.path }, 'Auth rate limit exceeded');
    res.status(429).json(options.message);
  },
});

// General API: moderate
const apiLimiter = rateLimit({
  windowMs: parseInt(process.env.RATE_LIMIT_WINDOW_MS) || 60 * 1000, // 1 minute
  max: parseInt(process.env.RATE_LIMIT_MAX) || 100,
  store: new RedisStore('rl:api:'),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id || req.ip, // per-user, not per-IP
  message: { error: 'Rate limit exceeded. Slow down.' },
  skip: (req) => process.env.NODE_ENV === 'test',
});

// Message send: per user
const messageLimiter = rateLimit({
  windowMs: 60 * 1000,          // 1 minute
  max: parseInt(process.env.RATE_LIMIT_MESSAGE_MAX) || 30,
  store: new RedisStore('rl:msg:'),
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => req.user?.id,
  message: { error: 'You are sending messages too fast.' },
});

// Upload: very strict (prevent storage abuse)
const uploadLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 10,
  store: new RedisStore('rl:upload:'),
  keyGenerator: (req) => req.user?.id,
  message: { error: 'Upload rate limit exceeded.' },
});

// Slow down — adds latency before hard blocking (nicer UX)
const speedLimiter = slowDown({
  windowMs: 60 * 1000,
  delayAfter: 50,         // Start slowing after 50 req/min
  delayMs: (hits) => (hits - 50) * 100, // Add 100ms per request above limit
});

module.exports = { authLimiter, apiLimiter, messageLimiter, uploadLimiter, speedLimiter };
