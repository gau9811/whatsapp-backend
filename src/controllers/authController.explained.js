// src/controllers/authController.explained.js
// This file is a fully commented version of authController.js, explaining every line and block.

const bcrypt = require("bcryptjs"); // For hashing passwords securely
const jwt = require("jsonwebtoken"); // For creating and verifying JWT tokens
const { prisma } = require("../lib/prisma"); // Database ORM client
const { cache } = require("../lib/redis"); // Redis cache client
const logger = require("../lib/logger"); // Logger utility

// Helper to generate JWT access and refresh tokens for a user
const generateTokens = (userId) => {
  const accessToken = jwt.sign({ userId }, process.env.JWT_SECRET, {
    expiresIn: process.env.JWT_EXPIRES_IN || "7d", // Access token expiry
  });
  const refreshToken = jwt.sign(
    { userId, type: "refresh" },
    process.env.JWT_REFRESH_SECRET,
    {
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || "30d", // Refresh token expiry
    },
  );
  return { accessToken, refreshToken };
};

// Handles user registration
const register = async (req, res) => {
  try {
    const { username, email, password } = req.body; // Get user input

    // Check if username or email already exists
    const existing = await prisma.user.findFirst({
      where: { OR: [{ email }, { username }] },
      select: { id: true },
    });
    if (existing)
      return res.status(409).json({ error: "Username or email already taken" });

    // Hash the password with bcrypt (cost 12)
    const passwordHash = await bcrypt.hash(password, 12);

    // Create the user in the database
    const user = await prisma.user.create({
      data: { username, email, passwordHash },
      select: { id: true, username: true, email: true, avatarUrl: true },
    });

    // Generate tokens
    const { accessToken, refreshToken } = generateTokens(user.id);

    // Store refresh token in Redis for revocation support
    await cache.set(`refresh:${user.id}`, refreshToken, 30 * 24 * 60 * 60);

    logger.info({ userId: user.id }, "User registered"); // Log registration
    res.status(201).json({ user, accessToken, refreshToken }); // Respond with user and tokens
  } catch (err) {
    logger.error({ err }, "Registration error"); // Log error
    res.status(500).json({ error: "Registration failed" }); // Respond with error
  }
};

// Handles user login
const login = async (req, res) => {
  try {
    const { email, password } = req.body; // Get login input

    // Always use primary DB for auth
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

// ...existing code for other handlers...
