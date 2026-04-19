# src/controllers/authController.js — Line-by-Line Explanation

```js
const bcrypt = require("bcryptjs");
const jwt = require("jsonwebtoken");
const { prisma } = require("../lib/prisma");
const { cache } = require("../lib/redis");
const logger = require("../lib/logger");
```

Imports libraries for password hashing, JWT, database, cache, and logging.

```js
const generateTokens = (userId) => {
  const accessToken = jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d",
  });
  const refreshToken = jwt.sign(
    { userId, type: "refresh" },
    process.env.JWT_REFRESH_SECRET,
    {
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d",
    },
  );
  return { accessToken, refreshToken };
};
```

Generates JWT access and refresh tokens for a user.

```js
const register = async (req, res) => {
  try {
    const { username, email, password } = req.body;

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
      select: { id: true },
    });
    if (existing)
      return res.status(409).json({ error: "Username or email already taken" });

    // bcrypt cost 12 — strong but ~300ms (acceptable for registration)
    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: { username, email, passwordHash },
      select: { id: true, username: true, email: true, avatarUrl: true },
    });

    const { accessToken, refreshToken } = generateTokens(user.id);

    // Store refresh token in Redis for revocation support
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 60 * 60);

    logger.info({ userId: user.id }, "User registered");
    res.status(201).json({ user, accessToken, refreshToken });
  } catch (err) {
    logger.error({ err }, "Registration error");
    res.status(500).json({ error: "Registration failed" });
  }
};
```

Handles user registration: checks for duplicates, hashes password, creates user, issues tokens, stores refresh token, logs, and responds.

```js
const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Always use primary for auth (replica lag risk)
    const user = await prisma.user.findUnique({
      where: { email },
      select: {
        id: true,
        username: true,
        email: true,
        avatarUrl: true,
        passwordHash: true,
        isBanned: true,
      },
    });

    if (!user) {
      // Constant-time comparison even on not found (prevent timing attacks)
      // ...existing code...
    }
    // ...existing code...
  } catch (err) {
    // ...existing code...
  }
};
```

Handles user login: fetches user, checks password, issues tokens, and handles errors.

---

For any line or block, ask for a deeper explanation or real-world example!

---

# src/controllers/chatController.js — Line-by-Line Explanation

```js
const { prisma, prismaRead } = require("../lib/prisma");
const { cache } = require("../lib/redis");
const logger = require("../lib/logger");
```

Imports database, cache, and logger utilities.

```js
// TTLs
const CHAT_LIST_TTL = 30; // 30s — refreshes frequently
const MESSAGES_TTL = 60; // 60s
```

Defines cache time-to-live for chat lists and messages.

```js
const getOrCreateChat = async (req, res) => {
  try {
    const { targetUserId } = req.body;
    const myId = req.user.id;

    if (targetUserId === myId)
      return res.status(400).json({ error: "Cannot chat with yourself" });

    // Deterministic cache key regardless of who initiates
    const pairKey = [myId, targetUserId].sort().join(":");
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
        messages: {
          orderBy: { createdAt: "desc" },
          take: 1,
          include: { sender: { select: { id: true, username: true } } },
        },
      },
    });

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
      // Invalidate chat lists for both users
      await Promise.all([
        cache.del(`chats:${myId}`),
        cache.del(`chats:${targetUserId}`),
      ]);
    }

    await cache.set(cacheKey, chat, 300);
    res.status(chat ? 200 : 201).json(chat);
  } catch (err) {
    logger.error({ err }, "getOrCreateChat error");
    res.status(500).json({ error: "Failed to get or create chat" });
  }
};
```

Handles getting or creating a one-on-one chat: checks cache, DB, creates if needed, caches, and responds.

---

For any line or block, ask for a deeper explanation or real-world example!

---

# src/controllers/uploadController.js — Line-by-Line Explanation

```js
// High-scale upload strategy:
// 1. Client requests a presigned URL from our server
// 2. Client uploads directly to S3 (our server handles 0 bytes)
// 3. Client sends the S3 key back to us to attach to a message
// This means media upload does NOT consume our server bandwidth/memory at all.

const { upload } = require("../lib/s3");
const { uploadLimiter } = require("../middleware/rateLimiter");
const logger = require("../lib/logger");

const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
];

const MAX_SIZE = (parseInt(process.env.MAX_FILE_SIZE_MB) || 50) * 1024 * 1024;
```

Defines allowed file types and max upload size.

```js
// Step 1: Client requests presigned upload URL
const requestUploadUrl = async (req, res) => {
  try {
    const { mimeType, originalName, fileSize } = req.body;

    if (!ALLOWED_TYPES.includes(mimeType)) {
      return res
        .status(400)
        .json({ error: `File type not allowed: ${mimeType}` });
    }

    if (fileSize > MAX_SIZE) {
      return res
        .status(400)
        .json({
          error: `File too large. Max ${process.env.MAX_FILE_SIZE_MB || 50}MB`,
        });
    }

    const result = await upload.getPresignedUploadUrl(
      mimeType,
      originalName,
      req.user.id,
    );

    logger.info(
      { userId: req.user.id, mimeType, fileSize },
      "Presigned URL issued",
    );
    res.json(result); // { uploadUrl, key, cdnUrl }
  } catch (err) {
    logger.error({ err }, "requestUploadUrl error");
    res.status(500).json({ error: "Failed to generate upload URL" });
  }
};
```

Handles presigned URL requests: validates type/size, generates URL, logs, and responds.

```js
// Step 2: Confirm upload completed (called after S3 upload)
const confirmUpload = async (req, res) => {
  try {
    const { key, mimeType } = req.body;

    // Verify the key belongs to this user
    if (!key.includes(req.user.id)) {
      return res.status(403).json({ error: "File ownership mismatch" });
    }

    const cdnUrl = process.env.CDN_URL
      ? `${process.env.CDN_URL}/${key}`
      : `https://${process.env.S3_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    res.json({ url: cdnUrl, key, mimeType });
  } catch (err) {
    logger.error({ err }, "confirmUpload error");
    // ...existing code...
  }
};
```

Handles upload confirmation: checks ownership, builds CDN URL, and responds.

---

For any line or block, ask for a deeper explanation or real-world example!

---

# src/lib/logger.js — Line-by-Line Explanation

```js
const pino = require("pino");

const logger = pino({
  level: process.env.LOG_LEVEL || "info",
  // In production: JSON. In dev: pretty print
  transport:
    process.env.NODE_ENV !== "production"
      ? {
          target: "pino-pretty",
          options: {
            colorize: true,
            translateTime: "HH:MM:ss",
            ignore: "pid,hostname",
          },
        }
      : undefined,
  base: {
    pid: process.pid,
    env: process.env.NODE_ENV,
    instance: process.env.INSTANCE_ID || "unknown",
  },
  redact: {
    paths: [
      "req.headers.authorization",
      "req.body.password",
      "*.passwordHash",
      "*.token",
    ],
    censor: "[REDACTED]",
  },
  serializers: {
    err: pino.stdSerializers.err,
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
  },
});

module.exports = logger;
```

Sets up the logger with pretty-print in dev, redacts sensitive data, and exports it.

---

For any line or block, ask for a deeper explanation or real-world example!

---

# src/lib/prisma.js — Line-by-Line Explanation

```js
// Two Prisma clients: primary (writes) + replica (reads)
// This alone cuts primary DB load by ~60-70% for chat apps
// since reads massively outnumber writes.

const { PrismaClient } = require("@prisma/client");
const logger = require("./logger");

const logConfig =
  process.env.NODE_ENV === "development"
    ? ["query", "error", "warn"]
    : ["error"];

// Primary — ALL writes go here
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL } },
  log: logConfig,
  errorFormat: "minimal",
});

// Read replica — reads go here when ENABLE_READ_REPLICA=true
const prismaRead =
  process.env.ENABLE_READ_REPLICA === "true"
    ? new PrismaClient({
        datasources: {
          db: {
            url: process.env.DATABASE_READ_URL || process.env.DATABASE_URL,
          },
        },
        log: logConfig,
        errorFormat: "minimal",
      })
    : prisma; // Fallback to primary if replica not configured

prisma.$on("error", (e) =>
  logger.error({ msg: e.message, target: e.target }, "Prisma primary error"),
);
prismaRead.$on("error", (e) =>
  logger.error({ msg: e.message, target: e.target }, "Prisma replica error"),
);

// Graceful shutdown
process.on("beforeExit", async () => {
  await prisma.$disconnect();
  if (process.env.ENABLE_READ_REPLICA === "true")
    await prismaRead.$disconnect();
});

module.exports = { prisma, prismaRead };
```

Sets up primary and replica Prisma clients, error logging, and graceful shutdown.

---

For any line or block, ask for a deeper explanation or real-world example!

---

# src/lib/queues.js — Line-by-Line Explanation

```js
const { Queue, QueueEvents } = require("bullmq");
const { redisBull } = require("./redis");
const logger = require("./logger");

const CONNECTION = { connection: redisBull };

const DEFAULT_JOB_OPTIONS = {
  removeOnComplete: { count: 1000 }, // keep last 1000 completed jobs
  removeOnFail: { count: 5000 }, // keep last 5000 failed jobs for debugging
  attempts: 3,
  backoff: { type: "exponential", delay: 2000 },
};

// Queue definitions
const messageQueue = new Queue("messages", {
  ...CONNECTION,
  defaultJobOptions: DEFAULT_JOB_OPTIONS,
});
const notificationQueue = new Queue("notifications", {
  ...CONNECTION,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, priority: 1 },
});
const mediaQueue = new Queue("media", {
  ...CONNECTION,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 2 },
});
const cleanupQueue = new Queue("cleanup", {
  ...CONNECTION,
  defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 },
});

// Job Factories
const jobs = {
  async fanoutMessage(message, recipientIds) {
    await messageQueue.add(
      "fanout",
      { message, recipientIds },
      {
        jobId: `fanout-${message.id}`,
      },
    );
  },
  async sendPushNotification(userId, payload) {
    await notificationQueue.add(
      "push",
      { userId, payload },
      {
        priority: 1,
        delay: 0,
      },
    );
  },
  async processThumbnail(s3Key, mimeType, messageId) {
    await mediaQueue.add("thumbnail", { s3Key, mimeType, messageId });
  },
};
```

Sets up BullMQ queues for messages, notifications, media, and cleanup, and provides job-adding functions.

---

For any line or block, ask for a deeper explanation or real-world example!
