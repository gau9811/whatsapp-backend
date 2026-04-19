// src/controllers/uploadController.js
// High-scale upload strategy:
// 1. Client requests a presigned URL from our server
// 2. Client uploads directly to S3 (our server handles 0 bytes)
// 3. Client sends the S3 key back to us to attach to a message
// This means media upload does NOT consume our server bandwidth/memory at all.

const { upload } = require('../lib/s3');
const { uploadLimiter } = require('../middleware/rateLimiter');
const logger = require('../lib/logger');

const ALLOWED_TYPES = [
  'image/jpeg', 'image/png', 'image/gif', 'image/webp',
  'audio/mpeg', 'audio/ogg', 'audio/wav', 'audio/webm',
  'video/mp4', 'video/webm',
  'application/pdf', 'text/plain',
];

const MAX_SIZE = (parseInt(process.env.MAX_FILE_SIZE_MB) || 50) * 1024 * 1024;

// Step 1: Client requests presigned upload URL
const requestUploadUrl = async (req, res) => {
  try {
    const { mimeType, originalName, fileSize } = req.body;

    if (!ALLOWED_TYPES.includes(mimeType)) {
      return res.status(400).json({ error: `File type not allowed: ${mimeType}` });
    }

    if (fileSize > MAX_SIZE) {
      return res.status(400).json({ error: `File too large. Max ${process.env.MAX_FILE_SIZE_MB || 50}MB` });
    }

    const result = await upload.getPresignedUploadUrl(mimeType, originalName, req.user.id);

    logger.info({ userId: req.user.id, mimeType, fileSize }, 'Presigned URL issued');
    res.json(result); // { uploadUrl, key, cdnUrl }
  } catch (err) {
    logger.error({ err }, 'requestUploadUrl error');
    res.status(500).json({ error: 'Failed to generate upload URL' });
  }
};

// Step 2: Confirm upload completed (called after S3 upload)
const confirmUpload = async (req, res) => {
  try {
    const { key, mimeType } = req.body;

    // Verify the key belongs to this user
    if (!key.includes(req.user.id)) {
      return res.status(403).json({ error: 'File ownership mismatch' });
    }

    const cdnUrl = process.env.CDN_URL
      ? `${process.env.CDN_URL}/${key}`
      : `https://${process.env.S3_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    res.json({ url: cdnUrl, key, mimeType });
  } catch (err) {
    logger.error({ err }, 'confirmUpload error');
    res.status(500).json({ error: 'Upload confirmation failed' });
  }
};

// Fallback: Direct upload through server (for small files / testing)
const directUpload = async (req, res) => {
  try {
    if (!req.file) return res.status(400).json({ error: 'No file uploaded' });

    if (!ALLOWED_TYPES.includes(req.file.mimetype)) {
      return res.status(400).json({ error: 'File type not allowed' });
    }

    const result = await upload.uploadBuffer(
      req.file.buffer,
      req.file.mimetype,
      req.file.originalname,
      req.user.id
    );

    res.json(result);
  } catch (err) {
    logger.error({ err }, 'directUpload error');
    res.status(500).json({ error: 'Upload failed' });
  }
};

module.exports = { requestUploadUrl, confirmUpload, directUpload };
