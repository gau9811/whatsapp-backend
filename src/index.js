// src/index.js
require('dotenv').config();
const http = require('http');
const { Server } = require('socket.io');
const compression = require('compression');
const helmet = require('helmet');
const cors = require('cors');
const pinoHttp = require('pino-http');
const express = require('express');

const logger = require('./lib/logger');
const { redis } = require('./lib/redis');
const { prisma } = require('./lib/prisma');
const { initSocket } = require('./socket');

const authRoutes = require('./routes/auth');
const userRoutes = require('./routes/users');
const chatRoutes = require('./routes/chats');
const groupRoutes = require('./routes/groups');
const uploadRoutes = require('./routes/upload');
const callRoutes = require('./routes/calls');
const healthRoutes = require('./routes/health');

const { apiLimiter, speedLimiter } = require('./middleware/rateLimiter');

const app = express();
const httpServer = http.createServer(app);

// ── Security headers ──────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: false, // handled at nginx
  crossOriginResourcePolicy: { policy: 'cross-origin' },
}));

// ── CORS ──────────────────────────────────────────────────────
const allowedOrigins = (process.env.ALLOWED_ORIGINS || process.env.CLIENT_URL || 'http://localhost:5173').split(',');
app.use(cors({
  origin: (origin, cb) => {
    if (!origin || allowedOrigins.includes(origin)) return cb(null, true);
    cb(new Error(`CORS: origin ${origin} not allowed`));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'PATCH', 'OPTIONS'],
}));

// ── Compression (gzip responses) ──────────────────────────────
app.use(compression({ threshold: 1024 }));

// ── Request logging ───────────────────────────────────────────
app.use(pinoHttp({
  logger,
  autoLogging: { ignore: (req) => req.url === '/api/health' },
  customSuccessMessage: (req, res) => `${req.method} ${req.url} ${res.statusCode}`,
}));

// ── Body parsing ──────────────────────────────────────────────
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

// ── Trust proxy (behind nginx/load balancer) ──────────────────
app.set('trust proxy', 1);

// ── Global rate limiting ──────────────────────────────────────
app.use('/api/', apiLimiter);
app.use('/api/', speedLimiter);

// ── Routes ────────────────────────────────────────────────────
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/chats', chatRoutes);
app.use('/api/groups', groupRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/calls', callRoutes);

// ── 404 handler ───────────────────────────────────────────────
app.use((req, res) => {
  res.status(404).json({ error: `Route ${req.method} ${req.path} not found` });
});

// ── Global error handler ──────────────────────────────────────
app.use((err, req, res, next) => {
  logger.error({ err, url: req.url, method: req.method }, 'Unhandled error');
  const status = err.status || 500;
  const message = process.env.NODE_ENV === 'production' && status === 500
    ? 'Internal server error'
    : err.message;
  res.status(status).json({ error: message });
});

// ── Socket.io ─────────────────────────────────────────────────
const io = new Server(httpServer, {
  cors: {
    origin: allowedOrigins,
    methods: ['GET', 'POST'],
    credentials: true,
  },
  // Tuned for scale
  pingTimeout: 60000,
  pingInterval: 25000,
  upgradeTimeout: 30000,
  maxHttpBufferSize: 1e7,       // 10MB max
  transports: ['websocket'],    // WebSocket only — skip polling overhead
  allowEIO3: false,
  connectTimeout: 45000,
});

initSocket(io);

// ── Start server ──────────────────────────────────────────────
const PORT = parseInt(process.env.PORT) || 5000;

const start = async () => {
  // Verify connections
  try {
    await prisma.$connect();
    logger.info('PostgreSQL connected');

    await redis.ping();
    logger.info('Redis connected');
  } catch (err) {
    logger.fatal({ err }, 'Startup dependency check failed');
    process.exit(1);
  }

  httpServer.listen(PORT, () => {
    logger.info({
      port: PORT,
      env: process.env.NODE_ENV,
      pid: process.pid,
      instance: process.env.INSTANCE_ID,
    }, '🚀 Server ready');

    // Signal PM2 / orchestrator that we are ready
    if (process.send) process.send('ready');
  });
};

// ── Graceful shutdown ─────────────────────────────────────────
const shutdown = async (signal) => {
  logger.info({ signal }, 'Shutdown signal received');

  // 1. Stop accepting new connections
  httpServer.close(async () => {
    logger.info('HTTP server closed');

    try {
      // 2. Close Socket.io (wait for active events to drain)
      await new Promise((resolve) => io.close(resolve));

      // 3. Disconnect DB + Redis
      await prisma.$disconnect();
      redis.disconnect();

      logger.info('Graceful shutdown complete');
      process.exit(0);
    } catch (err) {
      logger.error({ err }, 'Error during shutdown');
      process.exit(1);
    }
  });

  // Force exit after 30s if graceful shutdown hangs
  setTimeout(() => {
    logger.error('Forced shutdown after timeout');
    process.exit(1);
  }, 30000);
};

process.on('SIGTERM', () => shutdown('SIGTERM'));
process.on('SIGINT', () => shutdown('SIGINT'));
process.on('uncaughtException', (err) => {
  logger.fatal({ err }, 'Uncaught exception');
  process.exit(1);
});
process.on('unhandledRejection', (reason) => {
  logger.error({ reason }, 'Unhandled promise rejection');
});

start();
