// src/middleware/validate.js
const { z } = require('zod');

// Validates req.body against a Zod schema
// Returns 400 with readable errors on failure
const validate = (schema) => (req, res, next) => {
  const result = schema.safeParse(req.body);
  if (!result.success) {
    const errors = result.error.errors.map((e) => ({
      field: e.path.join('.'),
      message: e.message,
    }));
    return res.status(400).json({ error: 'Validation failed', details: errors });
  }
  req.body = result.data; // Use sanitized/coerced data
  next();
};

// ── Schemas ───────────────────────────────────────────────────

const schemas = {
  register: z.object({
    username: z.string().min(2).max(30).regex(/^[a-zA-Z0-9_]+$/, 'Only letters, numbers, underscores'),
    email: z.string().email(),
    password: z.string().min(8).max(128),
  }),

  login: z.object({
    email: z.string().email(),
    password: z.string().min(1),
  }),

  sendMessage: z.object({
    chatId: z.string().uuid(),
    content: z.string().max(65535).optional(),
    type: z.enum(['TEXT', 'IMAGE', 'AUDIO', 'VIDEO', 'FILE']).default('TEXT'),
    mediaUrl: z.string().url().optional(),
    mediaMime: z.string().optional(),
    duration: z.number().int().positive().optional(),
  }),

  createGroup: z.object({
    name: z.string().min(1).max(100),
    description: z.string().max(500).optional(),
    memberIds: z.array(z.string().uuid()).min(1).max(256),
  }),

  createChat: z.object({
    targetUserId: z.string().uuid(),
  }),

  updateProfile: z.object({
    username: z.string().min(2).max(30).optional(),
    about: z.string().max(200).optional(),
  }),
};

module.exports = { validate, schemas };
