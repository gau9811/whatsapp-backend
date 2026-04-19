// src/routes/users.js
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { cache } = require('../lib/redis');
const { prismaRead, prisma } = require('../lib/prisma');
const logger = require('../lib/logger');

// Search users — cached per query
router.get('/search', authenticate, async (req, res) => {
  try {
    const { q } = req.query;
    if (!q || q.length < 2) return res.json([]);

    const cacheKey = `search:${q.toLowerCase().slice(0, 30)}`;
    let results = await cache.get(cacheKey);

    if (!results) {
      results = await prismaRead.user.findMany({
        where: {
          OR: [
            { username: { contains: q, mode: 'insensitive' } },
            { email: { contains: q, mode: 'insensitive' } },
          ],
          NOT: [{ id: req.user.id }, { isBanned: true }],
        },
        select: { id: true, username: true, avatarUrl: true, about: true, isOnline: true },
        take: 20,
        orderBy: { username: 'asc' },
      });
      await cache.set(cacheKey, results, 60); // 60s TTL on search results
    }

    res.json(results);
  } catch (err) {
    logger.error({ err }, 'Search error');
    res.status(500).json({ error: 'Search failed' });
  }
});

// Get user profile — cached
router.get('/:userId', authenticate, async (req, res) => {
  try {
    const { userId } = req.params;
    const cacheKey = `profile:${userId}`;
    let user = await cache.get(cacheKey);

    if (!user) {
      user = await prismaRead.user.findUnique({
        where: { id: userId },
        select: { id: true, username: true, avatarUrl: true, about: true, isOnline: true, lastSeen: true },
      });
      if (!user) return res.status(404).json({ error: 'User not found' });
      await cache.set(cacheKey, user, 300);
    }

    res.json(user);
  } catch (err) {
    res.status(500).json({ error: 'Failed to get profile' });
  }
});

// Update own profile
router.put('/me', authenticate, validate(schemas.updateProfile), async (req, res) => {
  try {
    const { username, about } = req.body;

    const updated = await prisma.user.update({
      where: { id: req.user.id },
      data: { ...(username && { username }), ...(about !== undefined && { about }) },
      select: { id: true, username: true, email: true, avatarUrl: true, about: true },
    });

    // Invalidate user cache
    await Promise.all([
      cache.del(`user:${req.user.id}`),
      cache.del(`profile:${req.user.id}`),
    ]);

    res.json(updated);
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'Username already taken' });
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

module.exports = router;
