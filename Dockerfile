# The Senizens — application image (API + prebuilt web frontend).
# Build:  docker build -t senizens-app .
# Run:    docker compose up -d --build   (app + PostgreSQL + MongoDB + Redis + ChromaDB)
FROM node:24-alpine AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci
COPY apps/ apps/
COPY packages/ packages/
COPY scripts/build.mjs scripts/build.mjs
RUN npm run build

FROM node:24-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=3210
COPY package.json package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY apps/ apps/
COPY packages/ packages/
COPY scripts/ scripts/
COPY docs/ docs/
COPY --from=build /app/dist/ dist/
EXPOSE 3210
USER node
# /api/health answers 200 only when MongoDB and Redis config agree, so this
# doubles as the compose readiness probe. 5s startup grace for bootstrap.
HEALTHCHECK --interval=10s --timeout=4s --start-period=30s --retries=12 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT ?? 3210) + '/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
ENTRYPOINT ["node", "scripts/app-entrypoint.ts"]
