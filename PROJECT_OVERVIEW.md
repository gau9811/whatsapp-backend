# Project Overview: WhatsApp-Scaled

## Description
This project is a scalable backend system inspired by WhatsApp, designed to handle messaging, group chats, file uploads, and real-time communication. It leverages Node.js, Express, PostgreSQL, Redis, and Docker for robust, production-ready deployment.

## Key Features
- **Authentication**: Secure user authentication and authorization.
- **Chat System**: Real-time messaging, group chats, and call management.
- **File Uploads**: Handles media uploads with S3 integration.
- **Rate Limiting**: Protects APIs from abuse.
- **Socket.IO**: Real-time communication for chat and calls.
- **Worker Queues**: Background processing for message delivery.
- **Scalable Architecture**: Dockerized services, Nginx reverse proxy, and PostgreSQL database.

## Main Components
- **src/controllers/**: Business logic for authentication, chat, and uploads.
- **src/routes/**: API endpoints for users, chats, groups, uploads, and health checks.
- **src/socket/**: Real-time socket server for messaging and calls.
- **src/workers/**: Background workers for message processing.
- **prisma/**: Database schema and migrations.
- **nginx/**: Reverse proxy configuration.
- **postgres/**: Database configuration.
- **Dockerfile & docker-compose.yml**: Containerization and orchestration.

## How to Run
1. Install dependencies: `npm install`
2. Start with Docker: `docker-compose up --build`
3. Access API endpoints via Nginx proxy.

## Technologies Used
- Node.js, Express
- PostgreSQL, Prisma ORM
- Redis
- Socket.IO
- AWS S3
- Docker, Nginx

## Author
- [Your Name]

---
For more details, see the README.md and source code files.