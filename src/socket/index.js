// src/socket/index.js
// KEY SCALING ADDITION: Redis adapter
// Without this, socket rooms are per-process memory.
// With this, all socket servers share state via Redis pub/sub.
// User on server-1 receives messages from user on server-3. ✓

const { createAdapter } = require('@socket.io/redis-adapter');
const jwt = require('jsonwebtoken');
const { redis, redisSub, cache } = require('../lib/redis');
const { prisma, prismaRead } = require('../lib/prisma');
const { jobs } = require('../lib/queues');
const logger = require('../lib/logger');

// Heartbeat interval (ms) — keeps presence alive in Redis
const PRESENCE_TTL = 70;        // seconds (slightly > heartbeat interval)
const HEARTBEAT_INTERVAL = 45000; // 45s

const initSocket = (io) => {
  // ── Redis Adapter (THE critical scaling piece) ─────────────
  io.adapter(createAdapter(redis, redisSub));
  logger.info('Socket.io Redis adapter initialized');

  // ── Auth middleware ────────────────────────────────────────
  io.use(async (socket, next) => {
    try {
      const token = socket.handshake.auth.token;
      if (!token) return next(new Error('No token'));

      // Check blacklist
      const isBlacklisted = await cache.get(`blacklist:${token.slice(-20)}`);
      if (isBlacklisted) return next(new Error('Token revoked'));

      let decoded;
      try {
        decoded = jwt.verify(token, process.env.JWT_SECRET);
      } catch {
        return next(new Error('Invalid token'));
      }

      // Try cache before DB
      let user = await cache.get(`user:${decoded.userId}`);
      if (!user) {
        user = await prismaRead.user.findUnique({
          where: { id: decoded.userId },
          select: { id: true, username: true, avatarUrl: true, isBanned: true },
        });
        if (user) await cache.set(`user:${decoded.userId}`, user, 300);
      }

      if (!user || user.isBanned) return next(new Error('Unauthorized'));

      socket.userId = user.id;
      socket.user = user;
      next();
    } catch (err) {
      next(new Error('Auth error'));
    }
  });

  // ── Connection handler ─────────────────────────────────────
  io.on('connection', async (socket) => {
    const userId = socket.userId;
    logger.info({ userId, socketId: socket.id }, 'Socket connected');

    // ── Presence ──────────────────────────────────────────────
    await cache.setPresence(userId, socket.id, PRESENCE_TTL);
    await prisma.user.update({ where: { id: userId }, data: { isOnline: true } });
    io.emit('user:online', { userId, isOnline: true });

    // Heartbeat — refreshes Redis TTL, prevents false offline
    const heartbeat = setInterval(async () => {
      await cache.refreshPresence(userId, PRESENCE_TTL);
    }, HEARTBEAT_INTERVAL);

    // ── Join chat rooms ───────────────────────────────────────
    const participations = await prismaRead.chatParticipant.findMany({
      where: { userId },
      select: { chatId: true },
    });
    participations.forEach((p) => socket.join(`chat:${p.chatId}`));
    logger.debug({ userId, rooms: participations.length }, 'Joined chat rooms');

    // ── Send message ──────────────────────────────────────────
    socket.on('message:send', async (data, ack) => {
      try {
        const { chatId, content, type = 'TEXT', mediaUrl, mediaMime, duration } = data;

        // Fast participant check via cache
        const participantKey = `participant:${chatId}:${userId}`;
        let isParticipant = await cache.get(participantKey);
        if (isParticipant === null) {
          const p = await prismaRead.chatParticipant.findFirst({ where: { chatId, userId } });
          isParticipant = !!p;
          await cache.set(participantKey, isParticipant, 300);
        }
        if (!isParticipant) {
          if (ack) ack({ error: 'Not a participant' });
          return;
        }

        // Write to DB via primary
        const message = await prisma.message.create({
          data: { chatId, senderId: userId, content, type, mediaUrl, mediaMime, duration, isDelivered: true },
          include: { sender: { select: { id: true, username: true, avatarUrl: true } } },
        });

        // Update chat updatedAt (triggers chat list re-sort)
        await prisma.chat.update({ where: { id: chatId }, data: { updatedAt: new Date() } });

        // Invalidate message cache for this chat
        await cache.delPattern(`messages:${chatId}:*`);

        // Broadcast to all connected sockets in the room (across ALL servers via Redis)
        io.to(`chat:${chatId}`).emit('message:new', message);

        // Queue background fanout for offline users (push notifications etc.)
        await jobs.fanoutMessage(message, []);

        if (ack) ack({ success: true, messageId: message.id });

        logger.debug({ userId, chatId, type }, 'Message sent');
      } catch (err) {
        logger.error({ err, userId }, 'message:send error');
        if (ack) ack({ error: 'Failed to send message' });
      }
    });

    // ── Typing ────────────────────────────────────────────────
    socket.on('typing:start', ({ chatId }) => {
      socket.to(`chat:${chatId}`).emit('typing:start', { chatId, userId });
    });

    socket.on('typing:stop', ({ chatId }) => {
      socket.to(`chat:${chatId}`).emit('typing:stop', { chatId, userId });
    });

    // ── Read receipts ─────────────────────────────────────────
    socket.on('message:read', async ({ chatId }) => {
      // Non-blocking DB update
      prisma.message.updateMany({
        where: { chatId, senderId: { not: userId }, isRead: false },
        data: { isRead: true },
      }).then(() => {
        socket.to(`chat:${chatId}`).emit('message:read', { chatId, userId });
      }).catch((err) => logger.error({ err }, 'Read receipt update failed'));
    });

    // ── Join new chat room ─────────────────────────────────────
    socket.on('chat:join', ({ chatId }) => {
      socket.join(`chat:${chatId}`);
    });

    // ── WebRTC signaling ──────────────────────────────────────
    socket.on('call:initiate', async ({ targetUserId, callType, offer }) => {
      try {
        const call = await prisma.call.create({
          data: { initiatorId: userId, receiverId: targetUserId, type: callType === 'video' ? 'VIDEO' : 'AUDIO', status: 'RINGING' },
        });
        // Find target user's socket via Redis — works across servers
        const targetSocketId = await cache.getPresence(targetUserId);
        if (targetSocketId) {
          io.to(targetSocketId).emit('call:incoming', {
            callId: call.id, callType,
            from: { id: socket.user.id, username: socket.user.username, avatarUrl: socket.user.avatarUrl },
            offer,
          });
        }
        socket.emit('call:initiated', { callId: call.id });
      } catch (err) {
        logger.error({ err }, 'call:initiate error');
        socket.emit('call:error', { error: 'Failed to initiate call' });
      }
    });

    socket.on('call:accept', async ({ callId, targetUserId, answer }) => {
      await prisma.call.update({ where: { id: callId }, data: { status: 'ACCEPTED', startedAt: new Date() } });
      const targetSocketId = await cache.getPresence(targetUserId);
      if (targetSocketId) io.to(targetSocketId).emit('call:accepted', { callId, answer });
    });

    socket.on('call:reject', async ({ callId, targetUserId }) => {
      await prisma.call.update({ where: { id: callId }, data: { status: 'REJECTED', endedAt: new Date() } });
      const targetSocketId = await cache.getPresence(targetUserId);
      if (targetSocketId) io.to(targetSocketId).emit('call:rejected', { callId });
    });

    socket.on('call:end', async ({ callId, targetUserId }) => {
      await prisma.call.update({ where: { id: callId }, data: { status: 'ENDED', endedAt: new Date() } });
      const targetSocketId = await cache.getPresence(targetUserId);
      if (targetSocketId) io.to(targetSocketId).emit('call:ended', { callId });
      socket.emit('call:ended', { callId });
    });

    socket.on('call:ice-candidate', async ({ targetUserId, candidate }) => {
      const targetSocketId = await cache.getPresence(targetUserId);
      if (targetSocketId) io.to(targetSocketId).emit('call:ice-candidate', { candidate, from: userId });
    });

    // ── Disconnect ────────────────────────────────────────────
    socket.on('disconnect', async (reason) => {
      clearInterval(heartbeat);

      // Only mark offline if presence key is gone (no other tabs/devices)
      const presence = await cache.getPresence(userId);
      if (!presence || presence === socket.id) {
        await cache.delPresence(userId);
        await prisma.user.update({ where: { id: userId }, data: { isOnline: false, lastSeen: new Date() } });
        io.emit('user:online', { userId, isOnline: false, lastSeen: new Date() });
      }

      logger.info({ userId, reason }, 'Socket disconnected');
    });
  });
};

module.exports = { initSocket };
