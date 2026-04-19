// src/controllers/chatController.explained.js
// This file is a fully commented version of chatController.js, explaining every line and block.

const { prisma, prismaRead } = require("../lib/prisma"); // Database ORM clients (write/read)
const { cache } = require("../lib/redis"); // Redis cache client
const logger = require("../lib/logger"); // Logger utility

// Cache time-to-live values for chat lists and messages
const CHAT_LIST_TTL = 30; // 30 seconds
const MESSAGES_TTL = 60; // 60 seconds

// Handles getting or creating a one-on-one chat
const getOrCreateChat = async (req, res) => {
  try {
    const { targetUserId } = req.body; // The user to chat with
    const myId = req.user.id; // The current user's ID

    // Prevent chatting with yourself
    if (targetUserId === myId)
      return res.status(400).json({ error: "Cannot chat with yourself" });

    // Create a deterministic cache key for the chat pair
    const pairKey = [myId, targetUserId].sort().join(":");
    const cacheKey = `chat:pair:${pairKey}`;

    // Try to get the chat from cache
    let chat = await cache.get(cacheKey);
    if (chat) return res.json(chat);

    // Check if a chat already exists in the database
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
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { sender: { select: { id: true, username: true } } },
        },
      },
    });

    // If no chat exists, create a new one
    if (!chat) {
      chat = await prisma.chat.create({
        data: {
          isGroup: false,
          participants: {
            create: [{ userId: myId }, { userId: targetUserId }],
          },
        },
        include: { participants: true, messages: true },
      });
      // Invalidate chat lists for both users in cache
      await Promise.all([
        cache.del(`chats:${myId}`),
        cache.del(`chats:${targetUserId}`),
      ]);
    }

    // Cache the chat for future requests
    await cache.set(cacheKey, chat, 300);
    res.status(chat ? 200 : 201).json(chat); // Respond with chat
  } catch (err) {
    logger.error({ err }, "getOrCreateChat error"); // Log error
    res.status(500).json({ error: "Failed to get or create chat" }); // Respond with error
  }
};

// ...existing code for other handlers...
