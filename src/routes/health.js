// src/routes/health.js
const router = require('express').Router();
const { prisma, prismaRead } = require('../lib/prisma');
const { redis } = require('../lib/redis');
const { messageQueue, notificationQueue } = require('../lib/queues');
const logger = require('../lib/logger');
const os = require('os');

// ── Lightweight liveness probe (nginx, K8s) ───────────────────
// Just checks the process is alive — no DB/Redis
router.get('/live', (req, res) => {
  res.status(200).json({ status: 'ok', pid: process.pid });
});

// ── Readiness probe — checks all dependencies ─────────────────
// K8s uses this to decide if traffic should route here
router.get('/ready', async (req, res) => {
  const checks = {};
  let allHealthy = true;

  // Redis
  try {
    const pong = await Promise.race([
      redis.ping(),
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 2000)),
    ]);
    checks.redis = { status: pong === 'PONG' ? 'ok' : 'degraded' };
  } catch (err) {
    checks.redis = { status: 'down', error: err.message };
    allHealthy = false;
  }

  // PostgreSQL primary
  try {
    await Promise.race([
      prisma.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    checks.db_primary = { status: 'ok' };
  } catch (err) {
    checks.db_primary = { status: 'down', error: err.message };
    allHealthy = false;
  }

  // PostgreSQL read replica (non-critical)
  try {
    await Promise.race([
      prismaRead.$queryRaw`SELECT 1`,
      new Promise((_, reject) => setTimeout(() => reject(new Error('timeout')), 3000)),
    ]);
    checks.db_replica = { status: 'ok' };
  } catch (err) {
    checks.db_replica = { status: 'degraded', error: err.message };
    // replica down = degraded, not fatal
  }

  const statusCode = allHealthy ? 200 : 503;
  res.status(statusCode).json({
    status: allHealthy ? 'healthy' : 'unhealthy',
    checks,
    uptime: Math.floor(process.uptime()),
    pid: process.pid,
    instance: process.env.INSTANCE_ID,
  });
});

// ── Deep health — full system stats (protected) ───────────────
router.get('/deep', async (req, res) => {
  // Protect with a shared secret token
  const secret = req.headers['x-health-secret'];
  if (secret !== process.env.HEALTH_CHECK_SECRET) {
    return res.status(401).json({ error: 'Unauthorized' });
  }

  try {
    const [redisInfo, msgQueueCounts, notifQueueCounts] = await Promise.all([
      redis.info('memory'),
      messageQueue.getJobCounts(),
      notificationQueue.getJobCounts(),
    ]);

    const memInfo = redisInfo.split('\r\n').reduce((acc, line) => {
      const [key, val] = line.split(':');
      if (key && val) acc[key.trim()] = val.trim();
      return acc;
    }, {});

    const memUsage = process.memoryUsage();

    res.json({
      status: 'ok',
      timestamp: new Date().toISOString(),
      server: {
        pid: process.pid,
        instance: process.env.INSTANCE_ID,
        uptime: Math.floor(process.uptime()),
        nodeVersion: process.version,
        env: process.env.NODE_ENV,
        cpus: os.cpus().length,
        loadAvg: os.loadavg(),
        freeMemMB: Math.round(os.freemem() / 1024 / 1024),
        totalMemMB: Math.round(os.totalmem() / 1024 / 1024),
      },
      process: {
        heapUsedMB: Math.round(memUsage.heapUsed / 1024 / 1024),
        heapTotalMB: Math.round(memUsage.heapTotal / 1024 / 1024),
        rssMB: Math.round(memUsage.rss / 1024 / 1024),
        externalMB: Math.round(memUsage.external / 1024 / 1024),
      },
      redis: {
        usedMemoryMB: Math.round(parseInt(memInfo.used_memory || 0) / 1024 / 1024),
        peakMemoryMB: Math.round(parseInt(memInfo.used_memory_peak || 0) / 1024 / 1024),
        connectedClients: memInfo.connected_clients,
      },
      queues: {
        messages: msgQueueCounts,
        notifications: notifQueueCounts,
      },
    });
  } catch (err) {
    logger.error({ err }, 'Deep health check error');
    res.status(500).json({ status: 'error', error: err.message });
  }
});

// ── Root health (simple, public) ──────────────────────────────
router.get('/', (req, res) => {
  res.json({
    status: 'ok',
    app: process.env.APP_NAME || 'whatsapp-scaled',
    version: require('../../package.json').version,
    timestamp: new Date().toISOString(),
  });
});

module.exports = router;
