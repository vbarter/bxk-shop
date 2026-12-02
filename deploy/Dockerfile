# syntax=docker/dockerfile:1.7
# Reproducible two-stage build: frontend is compiled inside the image (no host-side dist/ needed).

FROM node:22.22-bookworm-slim AS build
WORKDIR /src
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json vite.config.ts index.html ./
COPY public/ ./public/
COPY src/ ./src/
# vite.config.ts imports server/index.mjs (dev API middleware), so the full server tree is needed to build.
COPY server/ ./server/
RUN npm run build

FROM node:22.22-bookworm-slim AS runtime
ENV NODE_ENV=production
WORKDIR /app
# Server has zero npm runtime dependencies (node:sqlite / node:crypto only).
COPY package.json ./package.json
COPY server/ ./server/
COPY --from=build /src/dist/ ./dist/
COPY scripts/create-admin.mjs scripts/backup.mjs scripts/verify-backup.mjs scripts/admall-check.mjs scripts/zpay-check.mjs scripts/email-check.mjs scripts/telegram-setup.mjs ./scripts/
USER 1000:1000
EXPOSE 5200
HEALTHCHECK --interval=15s --timeout=5s --start-period=15s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:'+(process.env.PORT||5200)+'/api/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]
CMD ["node", "server/start.mjs"]
