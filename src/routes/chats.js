// src/routes/chats.js
const router = require('express').Router();
const { getOrCreateChat, listChats, getChatMessages } = require('../controllers/chatController');
const { authenticate } = require('../middleware/auth');
const { validate, schemas } = require('../middleware/validate');

router.get('/',                       authenticate, listChats);
router.post('/',                      authenticate, validate(schemas.createChat), getOrCreateChat);
router.get('/:chatId/messages',       authenticate, getChatMessages);

module.exports = router;
