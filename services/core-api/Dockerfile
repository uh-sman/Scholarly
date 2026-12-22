FROM node:22-slim AS builder

WORKDIR /repo

# Copy shared monorepo types if imported by core-api
COPY packages/ ./packages/

WORKDIR /repo/services/core-api
COPY services/core-api/package.json services/core-api/package-lock.json ./
RUN npm ci

COPY services/core-api/ .
RUN npm run build

FROM node:22-slim AS runner

WORKDIR /repo/services/core-api
ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder /repo/services/core-api/package.json ./package.json
COPY --from=builder /repo/services/core-api/node_modules ./node_modules
COPY --from=builder /repo/services/core-api/dist ./dist
COPY --from=builder /repo/services/core-api/drizzle ./drizzle

EXPOSE 8080
CMD ["node", "dist/src/server.js"]
