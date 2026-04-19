// src/workers/messageWorker.js
// Runs as a separate process — handles background message fanout,
// push notification triggering, and read receipt aggregation.
// Scales independently from the API servers.

require('dotenv').config();
const { Worker } = require('bullmq');
const { redisBull } = require('../lib/redis');
const { prismaRead } = require('../lib/prisma');
const { jobs } = require('../lib/queues');
const logger = require('../lib/logger');

const CONCURRENCY = parseInt(process.env.QUEUE_CONCURRENCY) || 20;

const worker = new Worker(
  'messages',
  async (job) => {
    if (job.name === 'fanout') {
      const { message, recipientIds } = job.data;

      // Find all participants who are offline and queue push notifications
      const participants = await prismaRead.chatParticipant.findMany({
        where: { chatId: message.chatId },
        include: {
          // We need their push tokens
        },
      });

      const offlineParticipants = participants.filter((p) => p.userId !== message.senderId);

      // Queue push notifications for each offline user
      await Promise.allSettled(
        offlineParticipants.map((p) =>
          jobs.sendPushNotification(p.userId, {
            title: message.sender?.username || 'New message',
            body: message.type === 'TEXT' ? message.content?.slice(0, 100) : `Sent a ${message.type.toLowerCase()}`,
            data: { chatId: message.chatId, messageId: message.id },
          })
        )
      );

      logger.info({ jobId: job.id, chatId: message.chatId, notified: offlineParticipants.length }, 'Message fanout complete');
    }
  },
  {
    connection: redisBull,
    concurrency: CONCURRENCY,
    // Process jobs in batches for efficiency
    settings: {
      backoffStrategies: {
        exponential: (attemptsMade) => Math.min(attemptsMade * 2000, 30000),
      },
    },
  }
);

worker.on('completed', (job) => {
  logger.debug({ jobId: job.id, name: job.name }, 'Job completed');
});

worker.on('failed', (job, err) => {
  logger.error({ jobId: job?.id, name: job?.name, err }, 'Job failed');
});

worker.on('error', (err) => {
  logger.error({ err }, 'Worker error');
});

// Graceful shutdown
const shutdown = async () => {
  logger.info('Message worker shutting down...');
  await worker.close();
  process.exit(0);
};

process.on('SIGTERM', shutdown);
process.on('SIGINT', shutdown);

logger.info({ concurrency: CONCURRENCY }, 'Message worker started');
