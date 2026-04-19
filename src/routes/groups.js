// src/routes/groups.js
const router = require('express').Router();
const { authenticate, requireGroupAdmin } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');
const { prisma, prismaRead } = require('../lib/prisma');
const { cache } = require('../lib/redis');
const logger = require('../lib/logger');

// Create group
router.post('/', authenticate, validate(schemas.createGroup), async (req, res) => {
  try {
    const { name, description, memberIds } = req.body;
    const creatorId = req.user.id;
    const allIds = [...new Set([creatorId, ...memberIds])];

    const chat = await prisma.chat.create({
      data: {
        isGroup: true,
        participants: { create: allIds.map((uid) => ({ userId: uid })) },
        group: {
          create: {
            name, description, createdById: creatorId,
            members: { create: allIds.map((uid) => ({ userId: uid, role: uid === creatorId ? 'ADMIN' : 'MEMBER' })) },
          },
        },
      },
      include: {
        group: { include: { members: { include: { user: { select: { id: true, username: true, avatarUrl: true } } } } } },
        participants: true,
      },
    });

    // Invalidate chat lists for all members
    await Promise.all(allIds.map((uid) => cache.del(`chats:${uid}`)));

    logger.info({ groupId: chat.group?.id, memberCount: allIds.length }, 'Group created');
    res.status(201).json(chat);
  } catch (err) {
    logger.error({ err }, 'createGroup error');
    res.status(500).json({ error: 'Failed to create group' });
  }
});

// Get group info
router.get('/:groupId', authenticate, async (req, res) => {
  try {
    const cacheKey = `group:${req.params.groupId}`;
    let group = await cache.get(cacheKey);

    if (!group) {
      group = await prismaRead.group.findUnique({
        where: { id: req.params.groupId },
        include: {
          members: { include: { user: { select: { id: true, username: true, avatarUrl: true, isOnline: true } } } },
          createdBy: { select: { id: true, username: true } },
        },
      });
      if (!group) return res.status(404).json({ error: 'Group not found' });
      await cache.set(cacheKey, group, 120);
    }

    res.json(group);
  } catch (err) {
    res.status(500).json({ error: 'Failed to get group' });
  }
});

// Add member (admin only)
router.post('/:groupId/members', authenticate, requireGroupAdmin, async (req, res) => {
  try {
    const { groupId } = req.params;
    const { userId } = req.body;

    const group = await prismaRead.group.findUnique({ where: { id: groupId } });
    if (!group) return res.status(404).json({ error: 'Group not found' });

    await prisma.$transaction([
      prisma.groupMember.create({ data: { groupId, userId, role: 'MEMBER' } }),
      prisma.chatParticipant.create({ data: { chatId: group.chatId, userId } }),
    ]);

    await Promise.all([
      cache.del(`group:${groupId}`),
      cache.del(`chats:${userId}`),
      cache.del(`participant:${group.chatId}:${userId}`),
    ]);

    res.json({ message: 'Member added' });
  } catch (err) {
    if (err.code === 'P2002') return res.status(409).json({ error: 'User already a member' });
    res.status(500).json({ error: 'Failed to add member' });
  }
});

// Remove member
router.delete('/:groupId/members/:userId', authenticate, async (req, res) => {
  try {
    const { groupId, userId } = req.params;

    // Must be admin OR removing yourself
    const membership = await prismaRead.groupMember.findFirst({
      where: { groupId, userId: req.user.id, role: 'ADMIN' },
    });
    if (!membership && req.user.id !== userId) {
      return res.status(403).json({ error: 'Permission denied' });
    }

    const group = await prismaRead.group.findUnique({ where: { id: groupId } });
    if (!group) return res.status(404).json({ error: 'Group not found' });

    await prisma.$transaction([
      prisma.groupMember.deleteMany({ where: { groupId, userId } }),
      prisma.chatParticipant.deleteMany({ where: { chatId: group.chatId, userId } }),
    ]);

    await Promise.all([
      cache.del(`group:${groupId}`),
      cache.del(`chats:${userId}`),
      cache.del(`participant:${group.chatId}:${userId}`),
    ]);

    res.json({ message: 'Member removed' });
  } catch (err) {
    res.status(500).json({ error: 'Failed to remove member' });
  }
});

module.exports = router;
