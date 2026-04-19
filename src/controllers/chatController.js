// src/controllers/chatController.js
const { prisma, prismaRead } = require('../lib/prisma');
const { cache } = require('../lib/redis');
const logger = require('../lib/logger');

// TTLs
const CHAT_LIST_TTL = 30;     // 30s — refreshes frequently
const MESSAGES_TTL = 60;      // 60s

const getOrCreateChat = async (req, res) => {
  try {
    const { targetUserId } = req.body;
    const myId = req.user.id;

    if (targetUserId === myId) return res.status(400).json({ error: 'Cannot chat with yourself' });

    // Deterministic cache key regardless of who initiates
    const pairKey = [myId, targetUserId].sort().join(':');
    const cacheKey = `chat:pair:${pairKey}`;

    let chat = await cache.get(cacheKey);
    if (chat) return res.json(chat);

    // Check existing chat
    chat = await prismaRead.chat.findFirst({
      where: {
        isGroup: false,
        AND: [
          { participants: { some: { userId: myId } } },
          { participants: { some: { userId: targetUserId } } },
        ],
      },
      include: {
        participants: true,
        messages: { orderBy: { createdAt: 'desc' }, take: 1, include: { sender: { select: { id: true, username: true } } } },
      },
    });

    if (!chat) {
      chat = await prisma.chat.create({
        data: {
          isGroup: false,
          participants: { create: [{ userId: myId }, { userId: targetUserId }] },
        },
        include: { participants: true, messages: true },
      });
      // Invalidate chat lists for both users
      await Promise.all([
        cache.del(`chats:${myId}`),
        cache.del(`chats:${targetUserId}`),
      ]);
    }

    await cache.set(cacheKey, chat, 300);
    res.status(chat ? 200 : 201).json(chat);
  } catch (err) {
    logger.error({ err }, 'getOrCreateChat error');
    res.status(500).json({ error: 'Failed to get or create chat' });
  }
};

const listChats = async (req, res) => {
  try {
    const userId = req.user.id;
    const cacheKey = `chats:${userId}`;

    let chats = await cache.get(cacheKey);
    if (chats) return res.json(chats);

    // Read replica for this expensive query
    chats = await prismaRead.chat.findMany({
      where: { participants: { some: { userId } } },
      include: {
        participants: true,
        group: {
          include: {
            members: {
              include: {
                user: { select: { id: true, username: true, avatarUrl: true, isOnline: true } },
              },
            },
          },
        },
        messages: {
          where: { deletedAt: null },
          orderBy: { createdAt: 'desc' },
          take: 1,
          include: { sender: { select: { id: true, username: true } } },
        },
      },
      orderBy: { updatedAt: 'desc' },
    });

    // Enrich 1-on-1 chats with other user info in one batch query
    const otherUserIds = chats
      .filter((c) => !c.isGroup)
      .flatMap((c) => c.participants.filter((p) => p.userId !== userId).map((p) => p.userId));

    const uniqueOtherIds = [...new Set(otherUserIds)];
    const otherUsers = uniqueOtherIds.length
      ? await prismaRead.user.findMany({
          where: { id: { in: uniqueOtherIds } },
          select: { id: true, username: true, avatarUrl: true, isOnline: true, lastSeen: true },
        })
      : [];

    const userMap = Object.fromEntries(otherUsers.map((u) => [u.id, u]));

    const enriched = chats.map((chat) => {
      if (!chat.isGroup) {
        const otherId = chat.participants.find((p) => p.userId !== userId)?.userId;
        return { ...chat, otherUser: otherId ? userMap[otherId] : null };
      }
      return chat;
    });

    await cache.set(cacheKey, enriched, CHAT_LIST_TTL);
    res.json(enriched);
  } catch (err) {
    logger.error({ err }, 'listChats error');
    res.status(500).json({ error: 'Failed to list chats' });
  }
};

const getChatMessages = async (req, res) => {
  try {
    const { chatId } = req.params;
    const { cursor, limit = 30 } = req.query;
    const userId = req.user.id;
    const parsedLimit = Math.min(parseInt(limit) || 30, 100);

    // Verify participant (cached)
    const participantKey = `participant:${chatId}:${userId}`;
    let isParticipant = await cache.get(participantKey);

    if (isParticipant === null) {
      const p = await prismaRead.chatParticipant.findFirst({ where: { chatId, userId } });
      isParticipant = !!p;
      await cache.set(participantKey, isParticipant, 300);
    }

    if (!isParticipant) return res.status(403).json({ error: 'Not a participant' });

    const cacheKey = `messages:${chatId}:${cursor || 'latest'}:${parsedLimit}`;
    let messages = await cache.get(cacheKey);

    if (!messages) {
      messages = await prismaRead.message.findMany({
        where: {
          chatId,
          deletedAt: null,
          ...(cursor ? { createdAt: { lt: new Date(cursor) } } : {}),
        },
        include: { sender: { select: { id: true, username: true, avatarUrl: true } } },
        orderBy: { createdAt: 'desc' },
        take: parsedLimit,
      });

      messages = messages.reverse();
      await cache.set(cacheKey, messages, MESSAGES_TTL);
    }

    // Mark as read in background (don't await)
    prisma.message.updateMany({
      where: { chatId, senderId: { not: userId }, isRead: false },
      data: { isRead: true },
    }).catch((err) => logger.error({ err }, 'Mark read failed'));

    res.json(messages);
  } catch (err) {
    logger.error({ err }, 'getChatMessages error');
    res.status(500).json({ error: 'Failed to get messages' });
  }
};

module.exports = { getOrCreateChat, listChats, getChatMessages };
