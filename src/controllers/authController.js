// src/controllers/authController.js
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { prisma } = require('../lib/prisma');
const { cache } = require('../lib/redis');
const logger = require('../lib/logger');

const generateTokens = (userId) => {
  const accessToken = jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || '7d',
  });
  const refreshToken = jwt.sign({ userId, type: 'refresh' }, process.env.JWT_REFRESH_SECRET, {
    expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
  });
  return { accessToken, refreshToken };
};

const register = async (req, res) => {
  try {
    const { username, email, password } = req.body;

    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
      select: { id: true },
    });
    if (existing) return res.status(409).json({ error: 'Username or email already taken' });

    // bcrypt cost 12 — strong but ~300ms (acceptable for registration)
    const passwordHash = await bcrypt.hash(password, 12);

    const user = await prisma.user.create({
      data: { username, email, passwordHash },
      select: { id: true, username: true, email: true, avatarUrl: true },
    });

    const { accessToken, refreshToken } = generateTokens(user.id);

    // Store refresh token in Redis for revocation support
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 60 * 60);

    logger.info({ userId: user.id }, 'User registered');
    res.status(201).json({ user, accessToken, refreshToken });
  } catch (err) {
    logger.error({ err }, 'Registration error');
    res.status(500).json({ error: 'Registration failed' });
  }
};

const login = async (req, res) => {
  try {
    const { email, password } = req.body;

    // Always use primary for auth (replica lag risk)
    const user = await prisma.user.findUnique({
      where: { email },
      select: { id: true, username: true, email: true, avatarUrl: true, passwordHash: true, isBanned: true },
    });

    if (!user) {
      // Constant-time comparison even on not found (prevent timing attacks)
      await bcrypt.compare(password, '$2b$12$invalidhashtopreventtimingattack');
      return res.status(401).json({ error: 'Invalid credentials' });
    }

    if (user.isBanned) return res.status(403).json({ error: 'Account suspended' });

    const valid = await bcrypt.compare(password, user.passwordHash);
    if (!valid) return res.status(401).json({ error: 'Invalid credentials' });

    const { accessToken, refreshToken } = generateTokens(user.id);

    // Update online status + last seen
    await prisma.user.update({
      where: { id: user.id },
      data: { isOnline: true, lastSeen: new Date() },
    });

    // Invalidate stale cache
    await cache.del(`user:${user.id}`);
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 60 * 60);

    logger.info({ userId: user.id }, 'User logged in');

    const { passwordHash: _, ...safeUser } = user;
    res.json({ user: { ...safeUser, isOnline: true }, accessToken, refreshToken });
  } catch (err) {
    logger.error({ err }, 'Login error');
    res.status(500).json({ error: 'Login failed' });
  }
};

const refreshAccessToken = async (req, res) => {
  try {
    const { refreshToken } = req.body;
    if (!refreshToken) return res.status(400).json({ error: 'Refresh token required' });

    let decoded;
    try {
      decoded = jwt.verify(refreshToken, process.env.JWT_REFRESH_SECRET);
    } catch {
      return res.status(401).json({ error: 'Invalid refresh token' });
    }

    // Verify token matches stored one (single-use refresh tokens)
    const stored = await cache.get(`refresh:${decoded.userId}`);
    if (stored !== refreshToken) {
      return res.status(401).json({ error: 'Refresh token expired or reused' });
    }

    const { accessToken, refreshToken: newRefreshToken } = generateTokens(decoded.userId);
    await cache.set(`refresh:${decoded.userId}`, newRefreshToken, 30 * 24 * 60 * 60);

    res.json({ accessToken, refreshToken: newRefreshToken });
  } catch (err) {
    res.status(500).json({ error: 'Token refresh failed' });
  }
};

const logout = async (req, res) => {
  try {
    // Blacklist the current access token until it expires
    const token = req.token;
    const decoded = jwt.decode(token);
    if (decoded?.exp) {
      const ttl = decoded.exp - Math.floor(Date.now() / 1000);
      if (ttl > 0) await cache.set(`blacklist:${token.slice(-20)}`, '1', ttl);
    }

    // Delete refresh token
    await cache.del(`refresh:${req.user.id}`);

    // Update DB status
    await prisma.user.update({
      where: { id: req.user.id },
      data: { isOnline: false, lastSeen: new Date() },
    });

    // Invalidate user cache
    await cache.del(`user:${req.user.id}`);

    logger.info({ userId: req.user.id }, 'User logged out');
    res.json({ message: 'Logged out successfully' });
  } catch (err) {
    logger.error({ err }, 'Logout error');
    res.status(500).json({ error: 'Logout failed' });
  }
};

const me = async (req, res) => {
  res.json(req.user); // Already fetched + cached in auth middleware
};

module.exports = { register, login, refreshAccessToken, logout, me };
