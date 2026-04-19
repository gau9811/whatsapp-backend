# File-to-File Code Level Overview

This document provides a brief summary of the purpose and main logic of each key file in the project.

---

## Root Level

- **Dockerfile / docker-compose.yml**: Containerize and orchestrate the app, database, Redis, and Nginx.
- **ecosystem.config.js**: PM2 process manager configuration.
- **package.json**: Project dependencies and scripts.
- **README.md**: Project instructions.

## nginx/

- **nginx.conf**: Reverse proxy and load balancing configuration.

## postgres/

- **primary.conf**: PostgreSQL server configuration.

## prisma/

- **schema.prisma**: Database schema for users, messages, groups, etc.

## scripts/

- **loadTest.js**: Script for load testing the API.

## src/index.js\*\*: Main entry point. Sets up Express app, middleware, routes, and starts the server.

### src/controllers/

- **authController.js**: Handles user registration, login, and authentication logic.
- **chatController.js**: Manages chat messages, group messages, and chat history.
- **uploadController.js**: Handles file upload logic and S3 integration.

### src/lib/

- **logger.js**: Logging utility for the app.
- **prisma.js**: Initializes and exports Prisma client for DB access.
- **queues.js**: Sets up and manages background job queues (using Redis).
- **redis.js**: Redis client setup for caching and queues.
- **s3.js**: AWS S3 client setup for file storage.

### src/middleware/

- **auth.js**: Middleware for JWT authentication and user validation.
- **rateLimiter.js**: Middleware to limit API request rates.
- **validate.js**: Middleware for request validation (e.g., input schemas).

### src/routes/

- **auth.js**: API routes for authentication (register, login, etc.).
- **calls.js**: API routes for call signaling and management.
- **chats.js**: API routes for chat and group messaging.
- **groups.js**: API routes for group management.
- **health.js**: Health check endpoint.
- **upload.js**: API routes for file uploads.
- **users.js**: API routes for user management.

### src/socket/

- **index.js**: Sets up Socket.IO server for real-time messaging and events.

### src/workers/

- **messageWorker.js**: Background worker for processing and delivering messages.

---

For more details, see the code in each file or ask for a deep dive into any specific file or module.
