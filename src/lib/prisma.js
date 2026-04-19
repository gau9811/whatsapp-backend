// src/lib/prisma.js
// Two Prisma clients: primary (writes) + replica (reads)
// This alone cuts primary DB load by ~60-70% for chat apps
// since reads massively outnumber writes.

const { PrismaClient } = require('@prisma/client');
const logger = require('./logger');

const logConfig = process.env.NODE_ENV === 'development'
  ? ['query', 'error', 'warn']
  : ['error'];

// Primary — ALL writes go here
const prisma = new PrismaClient({
  datasources: { db: { url: process.env.DATABASE_URL } },
  log: logConfig,
  errorFormat: 'minimal',
});

// Read replica — reads go here when ENABLE_READ_REPLICA=true
const prismaRead = process.env.ENABLE_READ_REPLICA === 'true'
  ? new PrismaClient({
      datasources: { db: { url: process.env.DATABASE_READ_URL || process.env.DATABASE_URL } },
      log: logConfig,
      errorFormat: 'minimal',
    })
  : prisma; // Fallback to primary if replica not configured

prisma.$on('error', (e) => logger.error({ msg: e.message, target: e.target }, 'Prisma primary error'));
prismaRead.$on('error', (e) => logger.error({ msg: e.message, target: e.target }, 'Prisma replica error'));

// Graceful shutdown
process.on('beforeExit', async () => {
  await prisma.$disconnect();
  if (process.env.ENABLE_READ_REPLICA === 'true') await prismaRead.$disconnect();
});

module.exports = { prisma, prismaRead };
