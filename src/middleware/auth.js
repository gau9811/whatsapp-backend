// src/middleware/auth.js
const jwt = require('jsonwebtoken');
const { cache } = require('../lib/redis');
const { prismaRead } = require('../lib/prisma');
const logger = require('../lib/logger');

const authenticate = async (req, res, next) => {
  try {
    const authHeader = req.headers.authorization;
    if (!authHeader?.startsWith('Bearer ')) {
      return res.status(401).json({ error: 'No token provided' });
    }

    const token = authHeader.slice(7);

    // Check token blacklist in Redis (logout/revoked tokens)
    const isBlacklisted = await cache.get(`blacklist:${token.slice(-20)}`);
    if (isBlacklisted) {
      return res.status(401).json({ error: 'Token has been revoked' });
    }

    let decoded;
    try {
      decoded = jwt.verify(token, process.env.JWT_SECRET);
    } catch (err) {
      return res.status(401).json({ error: 'Invalid or expired token' });
    }

    // Try cache first — avoid DB hit on every request
    const cacheKey = `user:${decoded.userId}`;
    let user = await cache.get(cacheKey);

    if (!user) {
      // Cache miss — hit read replica
      user = await prismaRead.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, username: true, email: true, avatarUrl: true, isOnline: true, isBanned: true },
      });

      if (!user) return res.status(401).json({ error: 'User not found' });
      if (user.isBanned) return res.status(403).json({ error: 'Account suspended' });

      // Cache for 5 minutes
      await cache.set(cacheKey, user, parseInt(process.env.CACHE_TTL_USER) || 300);
    }

    req.user = user;
    req.token = token;
    next();
  } catch (err) {
    logger.error({ err }, 'Auth middleware error');
    return res.status(500).json({ error: 'Authentication error' });
  }
};

// Verify the requesting user is admin of a group
const requireGroupAdmin = async (req, res, next) => {
  try {
    const { groupId } = req.params;
    const { prismaRead } = require('../lib/prisma');

    const member = await prismaRead.groupMember.findFirst({
      where: { groupId, userId: req.user.id, role: 'ADMIN' },
    });

    if (!member) return res.status(403).json({ error: 'Admin access required' });
    next();
  } catch (err) {
    res.status(500).json({ error: 'Permission check failed' });
  }
};

module.exports = { authenticate, requireGroupAdmin };
