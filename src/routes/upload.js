// src/routes/upload.js
const router = require('express').Router();
const multer = require('multer');
const { authenticate } = require('../middleware/auth');
const { uploadLimiter } = require('../middleware/rateLimiter');
const { requestUploadUrl, confirmUpload, directUpload } = require('../controllers/uploadController');

// Memory storage for direct uploads (fallback)
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: (parseInt(process.env.MAX_FILE_SIZE_MB) || 50) * 1024 * 1024 },
});

// Step 1: Get presigned upload URL (recommended for production)
router.post('/presign', authenticate, uploadLimiter, requestUploadUrl);

// Step 2: Confirm upload after client uploads directly to S3
router.post('/confirm', authenticate, confirmUpload);

// Fallback: Direct upload through server (dev/testing only)
router.post('/direct', authenticate, uploadLimiter, upload.single('file'), directUpload);

module.exports = router;
