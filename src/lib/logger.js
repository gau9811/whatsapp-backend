// src/lib/logger.js
const pino = require('pino');

const logger = pino({
  level: process.env.LOG_LEVEL || 'info',
  // In production: JSON. In dev: pretty print
  transport: process.env.NODE_ENV !== 'production'
    ? { target: 'pino-pretty', options: { colorize: true, translateTime: 'HH:MM:ss', ignore: 'pid,hostname' } }
    : undefined,
  base: {
    pid: process.pid,
    env: process.env.NODE_ENV,
    instance: process.env.INSTANCE_ID || 'unknown',
  },
  redact: {
    paths: ['req.headers.authorization', 'req.body.password', '*.passwordHash', '*.token'],
    censor: '[REDACTED]',
  },
  serializers: {
    err: pino.stdSerializers.err,
    req: pino.stdSerializers.req,
    res: pino.stdSerializers.res,
  },
});

module.exports = logger;
