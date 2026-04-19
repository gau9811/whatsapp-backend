// src/lib/redis.js
const { Redis } = require('ioredis');
const logger = require('./logger');

const redisConfig = {
  host: process.env.REDIS_HOST || 'localhost',
  port: parseInt(process.env.REDIS_PORT) || 6379,
  password: process.env.REDIS_PASSWORD,
  maxRetriesPerRequest: 3,
  retryStrategy: (times) => {
    if (times > 10) {
      logger.error('Redis connection failed after 10 retries');
      return null;
    }
    return Math.min(times * 100, 3000);
  },
  reconnectOnError: (err) => {
    const targetErrors = ['READONLY', 'ECONNRESET'];
    return targetErrors.some((e) => err.message.includes(e));
  },
  lazyConnect: false,
  enableReadyCheck: true,
  keepAlive: 30000,
};

// Main client — for general cache operations
const redis = new Redis(redisConfig);

// Separate client for pub/sub (cannot be shared with regular commands)
const redisSub = new Redis(redisConfig);

// Separate client for BullMQ (needs its own connection)
const redisBull = new Redis({ ...redisConfig, maxRetriesPerRequest: null });

redis.on('connect', () => logger.info('Redis connected'));
redis.on('error', (err) => logger.error({ err }, 'Redis error'));
redis.on('reconnecting', () => logger.warn('Redis reconnecting...'));

// ─── Cache helpers ────────────────────────────────────────────

const CACHE_PREFIX = 'wa:';

const cache = {
  async get(key) {
    try {
      const val = await redis.get(CACHE_PREFIX + key);
      return val ? JSON.parse(val) : null;
    } catch (err) {
      logger.warn({ err, key }, 'Cache get failed');
      return null;
    }
  },

  async set(key, value, ttlSeconds = 300) {
    try {
      await redis.setex(CACHE_PREFIX + key, ttlSeconds, JSON.stringify(value));
    } catch (err) {
      logger.warn({ err, key }, 'Cache set failed');
    }
  },

  async del(key) {
    try {
      await redis.del(CACHE_PREFIX + key);
    } catch (err) {
      logger.warn({ err, key }, 'Cache del failed');
    }
  },

  async delPattern(pattern) {
    try {
      // Use SCAN instead of KEYS to avoid blocking Redis
      let cursor = '0';
      do {
        const [nextCursor, keys] = await redis.scan(cursor, 'MATCH', CACHE_PREFIX + pattern, 'COUNT', 100);
        cursor = nextCursor;
        if (keys.length) await redis.del(...keys);
      } while (cursor !== '0');
    } catch (err) {
      logger.warn({ err, pattern }, 'Cache delPattern failed');
    }
  },

  async mget(keys) {
    try {
      const prefixed = keys.map((k) => CACHE_PREFIX + k);
      const vals = await redis.mget(...prefixed);
      return vals.map((v) => (v ? JSON.parse(v) : null));
    } catch (err) {
      logger.warn({ err }, 'Cache mget failed');
      return keys.map(() => null);
    }
  },

  // Atomic increment (for counters, rate limiting)
  async incr(key, ttlSeconds = 60) {
    const fullKey = CACHE_PREFIX + key;
    const pipeline = redis.pipeline();
    pipeline.incr(fullKey);
    pipeline.expire(fullKey, ttlSeconds);
    const [[, count]] = await pipeline.exec();
    return count;
  },

  // Presence: mark user online with TTL (auto-expires if server dies)
  async setPresence(userId, socketId, ttlSeconds = 60) {
    await redis.setex(`${CACHE_PREFIX}presence:${userId}`, ttlSeconds, socketId);
  },

  async getPresence(userId) {
    return redis.get(`${CACHE_PREFIX}presence:${userId}`);
  },

  async delPresence(userId) {
    return redis.del(`${CACHE_PREFIX}presence:${userId}`);
  },

  // Heartbeat refresh for online users
  async refreshPresence(userId, ttlSeconds = 60) {
    const key = `${CACHE_PREFIX}presence:${userId}`;
    await redis.expire(key, ttlSeconds);
  },
};

module.exports = { redis, redisSub, redisBull, cache };
