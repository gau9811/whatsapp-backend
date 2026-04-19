// src/routes/auth.js
const router = require('express').Router();
const { register, login, refreshAccessToken, logout, me } = require('../controllers/authController');
const { authenticate } = require('../middleware/auth');
const { authLimiter } = require('../middleware/rateLimiter');
const { validate, schemas } = require('../middleware/validate');

router.post('/register', authLimiter, validate(schemas.register), register);
router.post('/login',    authLimiter, validate(schemas.login),    login);
router.post('/refresh',  authLimiter, refreshAccessToken);
router.post('/logout',   authenticate, logout);
router.get('/me',        authenticate, me);

module.exports = router;
