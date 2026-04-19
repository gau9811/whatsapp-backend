# ⚡ WhatsApp Backend — 10M Users Scale

Production-grade Node.js backend designed to handle **10 million daily active users**.

---

## What's different from the basic backend

| Feature | Basic | This (Scaled) |
|---|---|---|
| Database | Single PostgreSQL | Primary + Read Replica + PgBouncer |
| Socket.io | In-memory (1 server) | Redis adapter (N servers) |
| File storage | Local disk | AWS S3 + CDN presigned URLs |
| Caching | None | Redis (users, chats, messages, presence) |
| Rate limiting | None | Redis-backed distributed limiter |
| Upload strategy | Server proxies file | Client → S3 direct (presigned URL) |
| Auth | JWT verify each request | JWT + Redis blacklist + user cache |
| Background jobs | None | BullMQ workers (fanout, notifications) |
| Logging | console.log | Pino (structured JSON, redacts secrets) |
| Load balancer | None | nginx (least_conn, retry, WebSocket) |
| Servers | 1 process | 3+ API servers + 2 workers |
| Postgres config | Default | Tuned (shared_buffers, autovacuum, etc.) |
| Graceful shutdown | None | SIGTERM handler, drains connections |
| Health checks | None | /live, /ready, /deep endpoints |
| Input validation | None | Zod schemas on all endpoints |

---

## Architecture

```
Internet
    │
    ▼
 nginx (443)
 Rate limit │ SSL │ WebSocket upgrade
    │
    ├──────────────────┬─────────────────┐
    ▼                  ▼                 ▼
 API Server 1      API Server 2     API Server 3
 Node.js            Node.js           Node.js
    │                  │                 │
    └──────────────────┼─────────────────┘
                       │
          ┌────────────┼────────────┐
          ▼            ▼            ▼
       Redis        PgBouncer    S3 Bucket
    (adapter +    (pool 10K      (media)
     cache +       clients →
     queues)       200 DB conns)
                       │
               ┌───────┴───────┐
               ▼               ▼
         PG Primary       PG Replica
          (writes)          (reads)

BullMQ Workers (separate processes):
  - messageWorker    × 2  (fanout, receipts)
  - notificationWorker × 1 (push notifications)
```

---

## Capacity math

| Scale | DAU | Peak req/s | Concurrent sockets |
|---|---|---|---|
| Basic build | 50K | ~50 | ~2K |
| This build (3 servers) | 2M | ~500 | ~50K |
| This build (10 servers) | 10M | ~1,500 | ~200K |
| Add Kafka + Cassandra | 100M+ | ~15,000 | ~2M |

**Formula**: 10M DAU × 10 req/day ÷ 86,400s = **1,157 req/s sustained**
Peak is ~5–10× sustained = **5,000–10,000 req/s** — achievable with 10 server instances.

---

## Quick Start (Local Dev)

```bash
# 1. Clone / extract and install
npm install

# 2. Copy env
cp .env.example .env
# Edit: DATABASE_URL, REDIS_*, AWS_* (or disable S3 for dev)

# 3. Database setup
npx prisma migrate dev --name init
npx prisma generate

# 4. Start dependencies
docker-compose up redis pgbouncer postgres-primary -d

# 5. Run dev server (single process)
npm run dev

# 6. Run worker (separate terminal)
npm run worker
```

---

## Production Deploy

### Option A — Docker Compose (small scale, single server)
```bash
docker-compose up -d --build
# Starts: 3 API servers + 2 workers + nginx + postgres + redis
```

### Option B — PM2 (multi-core, single server)
```bash
npm install -g pm2
pm2 start ecosystem.config.js --env production
pm2 save
pm2 startup  # auto-start on server reboot
```

### Option C — Kubernetes (cloud scale)
```bash
# Use the provided docker-compose as reference for your K8s manifests
# Key resources:
# - Deployment: api (3+ replicas), worker-messages (2), worker-notifications (1)
# - Service: ClusterIP for api, LoadBalancer for nginx
# - HPA: scale api pods on CPU >70% or custom queue depth metric
# - PVC: for postgres data
# - Secrets: DATABASE_URL, JWT_SECRET, REDIS_PASSWORD, AWS keys
```

---

## Environment Variables

See `.env.example` for all variables. Key ones:

```bash
DATABASE_URL=          # Primary PostgreSQL via PgBouncer
DATABASE_READ_URL=     # Read replica via PgBouncer
REDIS_HOST=            # Redis master
ENABLE_READ_REPLICA=true
ENABLE_S3_UPLOAD=true
AWS_ACCESS_KEY_ID=
AWS_SECRET_ACCESS_KEY=
S3_BUCKET=
CDN_URL=               # CloudFront or Cloudflare URL
JWT_SECRET=            # 256-bit random string
JWT_REFRESH_SECRET=    # Different 256-bit random string
```

---

## API Endpoints

### Auth
| Method | Path | Rate limit | Description |
|---|---|---|---|
| POST | /api/auth/register | 10/15min | Register |
| POST | /api/auth/login | 10/15min | Login |
| POST | /api/auth/refresh | 10/15min | Refresh access token |
| POST | /api/auth/logout | 100/min | Logout (blacklists token) |
| GET | /api/auth/me | 100/min | Current user |

### Chats & Messages
| Method | Path | Description |
|---|---|---|
| GET | /api/chats | List all chats (cached 30s) |
| POST | /api/chats | Get or create 1-on-1 chat |
| GET | /api/chats/:id/messages?cursor=&limit= | Paginated messages |

### Upload (presigned S3 — recommended)
| Method | Path | Description |
|---|---|---|
| POST | /api/upload/presign | Get S3 presigned upload URL |
| POST | /api/upload/confirm | Confirm upload, get CDN URL |
| POST | /api/upload/direct | Direct upload (dev only) |

### Health
| Path | Use |
|---|---|
| /api/health/live | Liveness probe (K8s) |
| /api/health/ready | Readiness probe (K8s) |
| /api/health/deep | Full system stats (protected) |

---

## Socket Events

```js
// Client → Server
socket.emit('message:send', { chatId, content, type })
socket.emit('typing:start', { chatId })
socket.emit('typing:stop', { chatId })
socket.emit('message:read', { chatId })
socket.emit('call:initiate', { targetUserId, callType, offer })
socket.emit('call:accept', { callId, targetUserId, answer })
socket.emit('call:reject', { callId, targetUserId })
socket.emit('call:end', { callId, targetUserId })
socket.emit('call:ice-candidate', { targetUserId, candidate })

// Server → Client
socket.on('message:new', message)
socket.on('typing:start', { chatId, userId })
socket.on('typing:stop', { chatId, userId })
socket.on('message:read', { chatId, userId })
socket.on('user:online', { userId, isOnline, lastSeen })
socket.on('call:incoming', { callId, callType, from, offer })
socket.on('call:accepted', { callId, answer })
socket.on('call:rejected', { callId })
socket.on('call:ended', { callId })
socket.on('call:ice-candidate', { candidate, from })
```

---

## Load Testing

```bash
# Set a valid JWT token first
export TEST_TOKEN=your-token-here
export TEST_URL=http://localhost:5000

node scripts/loadTest.js
```

Target benchmarks for 10M users:
- Health check: >5,000 req/s
- Chat list (cached): >2,000 req/s, p99 <50ms  
- Chat list (cache miss): >500 req/s, p99 <200ms
- Message send (socket): >10,000 msg/s across cluster

---

## Database Indexes

All critical indexes are defined in `prisma/schema.prisma`:

- `Message(chatId, createdAt DESC)` — primary query for loading chat history
- `Message(chatId, isRead)` — unread count queries
- `ChatParticipant(userId)` — finding user's chats
- `ChatParticipant(chatId, userId)` — participant verification
- `User(isOnline)` — online users query

For 10M+ users, additionally consider:
- **Table partitioning** on `Message.createdAt` (monthly partitions)
- **Archiving** messages older than 1 year to cold storage
- **Sharding** by `chatId` at 50M+ users
