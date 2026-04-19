// src/lib/s3.js
const { S3Client, PutObjectCommand, DeleteObjectCommand, GetObjectCommand } = require('@aws-sdk/client-s3');
const { getSignedUrl } = require('@aws-sdk/s3-request-presigner');
const { v4: uuidv4 } = require('uuid');
const path = require('path');
const logger = require('./logger');

const s3 = new S3Client({
  region: process.env.AWS_REGION || 'ap-south-1',
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID,
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY,
  },
  // Connection pooling for high throughput
  maxAttempts: 3,
  requestHandler: {
    socketTimeout: 30000,
    connectionTimeout: 5000,
  },
});

const BUCKET = process.env.S3_BUCKET;
const CDN_URL = process.env.CDN_URL;

// Allowed MIME types and their folder prefixes
const MIME_TO_FOLDER = {
  'image/jpeg': 'images',
  'image/png': 'images',
  'image/gif': 'images',
  'image/webp': 'images',
  'audio/mpeg': 'audio',
  'audio/ogg': 'audio',
  'audio/wav': 'audio',
  'audio/webm': 'audio',
  'video/mp4': 'videos',
  'video/webm': 'videos',
  'application/pdf': 'docs',
  'text/plain': 'docs',
};

const upload = {
  /**
   * Upload a buffer/stream to S3
   * Returns the public CDN URL
   */
  async uploadBuffer(buffer, mimeType, originalName, userId) {
    const folder = MIME_TO_FOLDER[mimeType] || 'misc';
    const ext = path.extname(originalName) || '';
    const key = `${folder}/${userId}/${uuidv4()}${ext}`;

    await s3.send(new PutObjectCommand({
      Bucket: BUCKET,
      Key: key,
      Body: buffer,
      ContentType: mimeType,
      // Private by default — served via CDN/presigned URLs
      ACL: 'private',
      Metadata: {
        uploadedBy: userId,
        originalName: encodeURIComponent(originalName),
      },
      // Cache aggressively — media is immutable (UUID key)
      CacheControl: 'public, max-age=31536000, immutable',
    }));

    // Return CDN URL if configured, otherwise construct S3 URL
    const url = CDN_URL
      ? `${CDN_URL}/${key}`
      : `https://${BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    logger.info({ key, mimeType, size: buffer.length }, 'S3 upload complete');
    return { url, key, mimeType };
  },

  /**
   * Generate a presigned URL for direct browser upload
   * Client uploads directly to S3 — bypasses our server entirely
   * This is the high-scale approach (no bandwidth cost on our server)
   */
  async getPresignedUploadUrl(mimeType, originalName, userId) {
    if (!MIME_TO_FOLDER[mimeType]) {
      throw new Error(`File type not allowed: ${mimeType}`);
    }
    const folder = MIME_TO_FOLDER[mimeType];
    const ext = path.extname(originalName) || '';
    const key = `${folder}/${userId}/${uuidv4()}${ext}`;

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: mimeType,
        ACL: 'private',
        Metadata: { uploadedBy: userId },
        CacheControl: 'public, max-age=31536000, immutable',
      }),
      { expiresIn: parseInt(process.env.S3_PRESIGNED_URL_EXPIRES) || 3600 }
    );

    const cdnUrl = CDN_URL
      ? `${CDN_URL}/${key}`
      : `https://${BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    return { uploadUrl: url, key, cdnUrl };
  },

  /**
   * Generate a presigned GET URL for private files
   */
  async getPresignedDownloadUrl(key, expiresIn = 3600) {
    return getSignedUrl(s3, new GetObjectCommand({ Bucket: BUCKET, Key: key }), { expiresIn });
  },

  async deleteFile(key) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
      logger.info({ key }, 'S3 file deleted');
    } catch (err) {
      logger.error({ err, key }, 'S3 delete failed');
    }
  },
};

module.exports = { upload };
