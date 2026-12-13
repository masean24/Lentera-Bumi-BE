# ==============================================================================
# Lentera Bumi Backend — Multi-Stage Production Dockerfile (Coolify & Self-Host)
# ==============================================================================
# Catatan NDA: .dockerignore memblokir .local-aturan/, .env, data/, *.sqlite*.
# ==============================================================================

FROM node:24-alpine AS builder
WORKDIR /app

COPY package.json package-lock.json ./
RUN npm ci --include=dev

COPY tsconfig.json tsconfig.build.json ./
COPY src ./src
COPY sql ./sql
RUN npm run build

FROM node:24-alpine AS runner
WORKDIR /app

ENV NODE_ENV=production
ENV HOST=0.0.0.0
ENV PORT=4000

COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

COPY --from=builder /app/dist ./dist
COPY --from=builder /app/sql ./sql

RUN mkdir -p /app/data && chown -R node:node /app
USER node

EXPOSE 4000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD wget -qO- http://127.0.0.1:4000/api/kesehatan > /dev/null || exit 1

CMD ["node", "dist/index.js"]
