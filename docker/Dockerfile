# Foxhunt server image.
# Build from the repository root, so the build can reach server/, mobile/, admin/, and shared/:
#   docker build -f docker/Dockerfile -t foxhunt-server .

# Stage 1: compile the server to JavaScript.
FROM node:24-alpine AS build
WORKDIR /app/server
COPY server/package.json server/package-lock.json ./
RUN npm ci
COPY server/ ./
RUN npm run build

# Stage 2: the runtime image, with compiled code and production dependencies only.
FROM node:24-alpine
WORKDIR /app/server
ENV NODE_ENV=production \
    PORT=8080 \
    HTTPS_PORT=443

COPY server/package.json server/package-lock.json ./
RUN npm ci --omit=dev && npm cache clean --force

# The server finds mobile/, admin/, and shared/ relative to its own files, so keep the same layout.
COPY --chown=node:node --from=build /app/server/dist ./dist
COPY --chown=node:node server/config ./config
COPY --chown=node:node server/migrations ./migrations
COPY --chown=node:node server/schemas ./schemas
COPY --chown=node:node mobile/ /app/mobile/
COPY --chown=node:node admin/ /app/admin/
COPY --chown=node:node shared/ /app/shared/

# The database lives in data/, which the non-root user must be able to write.
RUN mkdir -p data && chown node:node data
USER node

EXPOSE 8080 443
VOLUME ["/app/server/data"]

# FOXHUNT_API_KEY and FOXHUNT_ADMIN_API_KEY must be supplied at run time. The server refuses to start without them.
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:' + (process.env.PORT || 8080) + '/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"

# Run node directly, so docker stop reaches the server and it shuts down cleanly.
CMD ["node", "dist/index.js"]
