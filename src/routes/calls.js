// src/routes/calls.js
const router = require('express').Router();
const { authenticate } = require('../middleware/auth');
const { prisma, prismaRead } = require('../lib/prisma');
const { cache } = require('../lib/redis');
const logger = require('../lib/logger');

router.post('/', authenticate, async (req, res) => {
  try {
    const { receiverId, type } = req.body;
    const call = await prisma.call.create({
      data: { initiatorId: req.user.id, receiverId, type, status: 'RINGING' },
    });
    res.status(201).json(call);
  } catch (err) {
    res.status(500).json({ error: 'Failed to initiate call' });
  }
});

router.put('/:callId/status', authenticate, async (req, res) => {
  try {
    const { status } = req.body;
    const call = await prisma.call.update({
      where: { id: req.params.callId },
      data: {
        status,
        ...(status === 'ACCEPTED' ? { startedAt: new Date() } : {}),
        ...(['ENDED', 'REJECTED', 'MISSED'].includes(status) ? { endedAt: new Date() } : {}),
      },
    });
    res.json(call);
  } catch (err) {
    res.status(500).json({ error: 'Failed to update call' });
  }
});

router.get('/history', authenticate, async (req, res) => {
  try {
    const cacheKey = `calls:${req.user.id}`;
    let calls = await cache.get(cacheKey);

    if (!calls) {
      calls = await prismaRead.call.findMany({
        where: { OR: [{ initiatorId: req.user.id }, { receiverId: req.user.id }] },
        include: {
          initiator: { select: { id: true, username: true, avatarUrl: true } },
          receiver: { select: { id: true, username: true, avatarUrl: true } },
        },
        orderBy: { createdAt: 'desc' },
        take: 50,
      });
      await cache.set(cacheKey, calls, 60);
    }

    res.json(calls);
  } catch (err) {
    res.status(500).json({ error: 'Failed to get call history' });
  }
});

module.exports = router;
