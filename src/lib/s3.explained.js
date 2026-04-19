// src/lib/s3.explained.js
// This file is a fully commented version of s3.js, explaining every line and block.

const {
  S3Client,
  PutObjectCommand,
  DeleteObjectCommand,
  GetObjectCommand,
} = require("@aws-sdk/client-s3"); // AWS S3 SDK
const { getSignedUrl } = require("@aws-sdk/s3-request-presigner"); // For presigned URLs
const { v4: uuidv4 } = require("uuid"); // For generating unique file keys
const path = require("path"); // Node.js path utilities
const logger = require("./logger"); // Logger utility

// Create an S3 client instance
const s3 = new S3Client({
  region: process.env.AWS_REGION || "ap-south-1", // AWS region
  credentials: {
    accessKeyId: process.env.AWS_ACCESS_KEY_ID, // AWS access key
    secretAccessKey: process.env.AWS_SECRET_ACCESS_KEY, // AWS secret key
  },
  // Connection pooling for high throughput
  maxAttempts: 3,
  requestHandler: {
    socketTimeout: 30000,
    connectionTimeout: 5000,
  },
});

const BUCKET = process.env.S3_BUCKET; // S3 bucket name
const CDN_URL = process.env.CDN_URL; // CDN URL (if any)

// Map MIME types to S3 folder prefixes
const MIME_TO_FOLDER = {
  "image/jpeg": "images",
  "image/png": "images",
  "image/gif": "images",
  "image/webp": "images",
  "audio/mpeg": "audio",
  "audio/ogg": "audio",
  "audio/wav": "audio",
  "audio/webm": "audio",
  "video/mp4": "videos",
  "video/webm": "videos",
  "application/pdf": "docs",
  "text/plain": "docs",
};

const upload = {
  /**
   * Upload a buffer/stream to S3 and return the public CDN URL
   */
  async uploadBuffer(buffer, mimeType, originalName, userId) {
    const folder = MIME_TO_FOLDER[mimeType] || "misc"; // Choose folder by type
    const ext = path.extname(originalName) || ""; // Get file extension
    const key = `${folder}/${userId}/${uuidv4()}${ext}`; // Unique S3 key

    await s3.send(
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        Body: buffer,
        ContentType: mimeType,
        ACL: "private", // Private by default
        Metadata: {
          uploadedBy: userId,
          originalName: encodeURIComponent(originalName),
        },
        CacheControl: "public, max-age=31536000, immutable", // Cache forever
      }),
    );

    // Return CDN URL if configured, otherwise S3 URL
    const url = CDN_URL
      ? `${CDN_URL}/${key}`
      : `https://${BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    logger.info({ key, mimeType, size: buffer.length }, "S3 upload complete");
    return { url, key, mimeType };
  },

  /**
   * Generate a presigned URL for direct browser upload
   */
  async getPresignedUploadUrl(mimeType, originalName, userId) {
    if (!MIME_TO_FOLDER[mimeType]) {
      throw new Error(`File type not allowed: ${mimeType}`);
    }
    const folder = MIME_TO_FOLDER[mimeType];
    const ext = path.extname(originalName) || "";
    const key = `${folder}/${userId}/${uuidv4()}${ext}`;

    const url = await getSignedUrl(
      s3,
      new PutObjectCommand({
        Bucket: BUCKET,
        Key: key,
        ContentType: mimeType,
        ACL: "private",
        Metadata: { uploadedBy: userId },
        CacheControl: "public, max-age=31536000, immutable",
      }),
      { expiresIn: parseInt(process.env.S3_PRESIGNED_URL_EXPIRES) || 3600 },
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
    return getSignedUrl(
      s3,
      new GetObjectCommand({ Bucket: BUCKET, Key: key }),
      { expiresIn },
    );
  },

  // Delete a file from S3
  async deleteFile(key) {
    try {
      await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }));
      logger.info({ key }, "S3 file deleted");
    } catch (err) {
      logger.error({ err, key }, "S3 delete failed");
    }
  },
};

module.exports = { upload }; // Export upload utilities
