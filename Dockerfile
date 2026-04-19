# Dockerfile — Multi-stage production build
FROM node:20-alpine AS base
RUN apk add --no-cache dumb-init
WORKDIR /app
ENV NODE_ENV=production

# ── Dependencies stage ────────────────────────────────────────
FROM base AS deps
COPY package*.json ./
RUN npm ci --only=production && npm cache clean --force

# ── Prisma generate stage ─────────────────────────────────────
FROM base AS prisma
COPY package*.json ./
COPY prisma ./prisma
RUN npm ci && npx prisma generate

# ── Final stage ───────────────────────────────────────────────
FROM base AS runner
# Non-root user for security
RUN addgroup --system --gid 1001 nodejs \
 && adduser  --system --uid 1001 nodeuser

COPY --from=deps   /app/node_modules ./node_modules
COPY --from=prisma /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=prisma /app/node_modules/@prisma ./node_modules/@prisma
COPY . .

RUN mkdir -p logs && chown -R nodeuser:nodejs /app
USER nodeuser

EXPOSE 5000

# dumb-init handles signal forwarding for graceful shutdown
ENTRYPOINT ["dumb-init", "--"]
CMD ["node", "src/index.js"]

HEALTHCHECK --interval=30s --timeout=10s --start-period=40s --retries=3 \
  CMD wget -qO- http://localhost:5000/api/health || exit 1
