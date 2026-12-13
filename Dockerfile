# syntax=docker/dockerfile:1

# ---------- Base ----------
FROM node:20-alpine AS base
WORKDIR /app
ENV NODE_ENV=production

# ---------- Dependencies (production only) ----------
FROM base AS deps
COPY package.json package-lock.json* ./
RUN if [ -f package-lock.json ]; then \
  npm ci --omit=dev; \
  else \
  npm install --omit=dev; \
  fi \
  && npm cache clean --force

# ---------- Test (opsional: docker build --target test .) ----------
FROM deps AS test
COPY src ./src
COPY test ./test
COPY server.js ./
RUN npm test

# ---------- Runtime ----------
FROM base AS runtime
COPY --from=deps --chown=node:node /app/node_modules ./node_modules
COPY --chown=node:node package.json server.js ./
COPY --chown=node:node src ./src

USER node

ENV HOST=0.0.0.0 \
  PORT=4004
EXPOSE 4004

HEALTHCHECK --interval=30s --timeout=5s --start-period=15s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 4000) + '/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

CMD ["node", "server.js"]
