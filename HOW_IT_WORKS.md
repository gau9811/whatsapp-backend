# How Things Work: WhatsApp-Scaled Backend

## 1. User Authentication

- Users register and log in via API endpoints.
- JWT tokens are issued for secure authentication.
- Middleware (`src/middleware/auth.js`) protects private routes.

## 2. Messaging & Groups

- Users can send direct messages or create group chats.
- Messages are processed by controllers (`src/controllers/chatController.js`).
- Real-time delivery is handled by Socket.IO (`src/socket/index.js`).
- Message persistence uses PostgreSQL via Prisma ORM.

## 3. File Uploads

- Users upload files (images, documents) through the upload API.
- Files are stored in AWS S3 (integration in `src/lib/s3.js`).
- Uploads are validated and rate-limited for security.

## 4. Real-Time Communication

- Socket.IO enables instant messaging and call signaling.
- Each user connects to the socket server for live updates.
- Events are broadcast to relevant users or groups.

## 5. Background Processing

- Message delivery and heavy tasks are offloaded to worker queues (`src/workers/messageWorker.js`).
- Redis is used for queue management and caching.

## 6. API Routing & Middleware

- All API endpoints are defined in `src/routes/`.
- Middleware handles validation, authentication, and rate limiting.

## 7. Database & Persistence

- PostgreSQL is the main database, managed via Prisma (`prisma/schema.prisma`).
- All user, message, and group data is stored and queried efficiently.

## 8. Deployment & Scaling

- Docker and Docker Compose orchestrate all services (Node.js, Nginx, PostgreSQL, Redis).
- Nginx acts as a reverse proxy for secure, scalable API access.

---

For more details, see the code in each referenced file and the main README.md.
