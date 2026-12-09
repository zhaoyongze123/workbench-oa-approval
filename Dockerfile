FROM node:22-bookworm-slim AS frontend-build
WORKDIR /app/frontend
COPY frontend/package.json frontend/package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY frontend ./
RUN npm run build

FROM node:22-bookworm-slim AS backend-build
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json basilos-ai-workbench-sdk-0.1.0-beta.9.tgz ./
RUN npm ci --no-audit --no-fund
COPY tsconfig.json ./
COPY src ./src
COPY scripts ./scripts
COPY drizzle ./drizzle
RUN npm run build && npm prune --omit=dev

FROM node:22-bookworm-slim AS runtime
ARG OA_APP_VERSION=0.0.0
ARG OA_BUILD_COMMIT=dev
ARG OA_BUILD_TIME=unknown
ENV NODE_ENV=production PORT=3108 HOST=0.0.0.0 \
    OA_APP_VERSION=${OA_APP_VERSION} \
    OA_BUILD_COMMIT=${OA_BUILD_COMMIT} \
    OA_BUILD_TIME=${OA_BUILD_TIME}
LABEL org.opencontainers.image.title="workbench-oa-approval" \
      org.opencontainers.image.version="${OA_APP_VERSION}" \
      org.opencontainers.image.revision="${OA_BUILD_COMMIT}" \
      org.opencontainers.image.created="${OA_BUILD_TIME}"
WORKDIR /app
RUN groupadd --system oa && useradd --system --gid oa --home /app oa
COPY --from=backend-build /app/package.json ./
COPY --from=backend-build /app/node_modules ./node_modules
COPY --from=backend-build /app/dist ./dist
COPY --from=backend-build /app/drizzle ./drizzle
COPY --from=backend-build /app/scripts ./scripts
COPY --from=frontend-build /app/frontend/dist ./frontend/dist
RUN mkdir -p /app/data && chown -R oa:oa /app
USER oa
EXPOSE 3108
HEALTHCHECK --interval=15s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3108/api/health/ready').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist/main.js"]
