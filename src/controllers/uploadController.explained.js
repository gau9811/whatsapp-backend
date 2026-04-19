// src/controllers/uploadController.explained.js
// This file is a fully commented version of uploadController.js, explaining every line and block.

// High-scale upload strategy:
// 1. Client requests a presigned URL from our server
// 2. Client uploads directly to S3 (our server handles 0 bytes)
// 3. Client sends the S3 key back to us to attach to a message
// This means media upload does NOT consume our server bandwidth/memory at all.

const { upload } = require("../lib/s3"); // S3 upload utility
const { uploadLimiter } = require("../middleware/rateLimiter"); // Rate limiter for uploads
const logger = require("../lib/logger"); // Logger utility

// Allowed MIME types for uploads
const ALLOWED_TYPES = [
  "image/jpeg",
  "image/png",
  "image/gif",
  "image/webp",
  "audio/mpeg",
  "audio/ogg",
  "audio/wav",
  "audio/webm",
  "video/mp4",
  "video/webm",
  "application/pdf",
  "text/plain",
];

// Maximum file size in bytes
const MAX_SIZE = (parseInt(process.env.MAX_FILE_SIZE_MB) || 50) * 1024 * 1024;

// Step 1: Client requests presigned upload URL
const requestUploadUrl = async (req, res) => {
  try {
    const { mimeType, originalName, fileSize } = req.body; // Get file info from request

    // Validate file type
    if (!ALLOWED_TYPES.includes(mimeType)) {
      return res
        .status(400)
        .json({ error: `File type not allowed: ${mimeType}` });
    }

    // Validate file size
    if (fileSize > MAX_SIZE) {
      return res
        .status(400)
        .json({
          error: `File too large. Max ${process.env.MAX_FILE_SIZE_MB || 50}MB`,
        });
    }

    // Generate presigned URL for direct S3 upload
    const result = await upload.getPresignedUploadUrl(
      mimeType,
      originalName,
      req.user.id,
    );

    logger.info(
      { userId: req.user.id, mimeType, fileSize },
      "Presigned URL issued",
    ); // Log event
    res.json(result); // Respond with uploadUrl, key, cdnUrl
  } catch (err) {
    logger.error({ err }, "requestUploadUrl error"); // Log error
    res.status(500).json({ error: "Failed to generate upload URL" }); // Respond with error
  }
};

// Step 2: Confirm upload completed (called after S3 upload)
const confirmUpload = async (req, res) => {
  try {
    const { key, mimeType } = req.body; // Get file key and type

    // Verify the key belongs to this user
    if (!key.includes(req.user.id)) {
      return res.status(403).json({ error: "File ownership mismatch" });
    }

    // Build CDN URL for the uploaded file
    const cdnUrl = process.env.CDN_URL
      ? `${process.env.CDN_URL}/${key}`
      : `https://${process.env.S3_BUCKET}.s3.${process.env.AWS_REGION}.amazonaws.com/${key}`;

    res.json({ url: cdnUrl, key, mimeType }); // Respond with file info
  } catch (err) {
    logger.error({ err }, "confirmUpload error"); // Log error
    // ...existing code...
  }
};

// ...existing code for other handlers...
