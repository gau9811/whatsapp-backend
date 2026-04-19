// src/lib/queues.js
const { Queue, QueueEvents } = require('bullmq');
const { redisBull } = require('./redis');
const logger = require('./logger');

const CONNECTION = { connection: redisBull };

const DEFAULT_JOB_OPTIONS = {
  removeOnComplete: { count: 1000 },  // keep last 1000 completed jobs
  removeOnFail: { count: 5000 },      // keep last 5000 failed jobs for debugging
  attempts: 3,
  backoff: { type: 'exponential', delay: 2000 },
};

// ── Queue definitions ─────────────────────────────────────────

// Message fanout — broadcast to offline users, store receipts
const messageQueue = new Queue('messages', {
  ...CONNECTION,
  defaultJobOptions: DEFAULT_JOB_OPTIONS,
});

// Push notifications (FCM / APNs)
const notificationQueue = new Queue('notifications', {
  ...CONNECTION,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, priority: 1 }, // high priority
});

// Media processing (thumbnails, compression)
const mediaQueue = new Queue('media', {
  ...CONNECTION,
  defaultJobOptions: { ...DEFAULT_JOB_OPTIONS, attempts: 2 },
});

// Cleanup jobs (delete old messages, purge expired tokens)
const cleanupQueue = new Queue('cleanup', {
  ...CONNECTION,
  defaultJobOptions: { removeOnComplete: true, removeOnFail: 100 },
});

// ── Job Factories ─────────────────────────────────────────────

const jobs = {
  async fanoutMessage(message, recipientIds) {
    await messageQueue.add('fanout', { message, recipientIds }, {
      jobId: `fanout-${message.id}`,  // deduplication key
    });
  },

  async sendPushNotification(userId, payload) {
    await notificationQueue.add('push', { userId, payload }, {
      priority: 1,
      delay: 0,
    });
  },

  async processThumbnail(s3Key, mimeType, messageId) {
    await mediaQueue.add('thumbnail', { s3Key, mimeType, messageId });
  },

  async scheduleCleanup(type, data) {
    await cleanupQueue.add(type, data, {
      delay: 5000, // run 5s after enqueue
    });
  },
};

// ── Monitoring ────────────────────────────────────────────────

const messageQueueEvents = new QueueEvents('messages', CONNECTION);
messageQueueEvents.on('failed', ({ jobId, failedReason }) => {
  logger.error({ jobId, reason: failedReason }, 'Message job failed');
});

module.exports = { messageQueue, notificationQueue, mediaQueue, cleanupQueue, jobs };
