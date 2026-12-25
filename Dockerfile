# Production Dockerfile for Brussels Big Bike Count (bbbc-backend)
FROM node:22-alpine AS builder

WORKDIR /app

# Install dependencies
COPY package*.json ./
RUN npm ci

# Copy source and build
COPY . .
RUN npm run build && npm prune --omit=dev

# Production runtime stage (distroless, nonroot, zero shell)
FROM gcr.io/distroless/nodejs22-debian13:nonroot AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder --chown=65532:65532 /app/package*.json ./
COPY --from=builder --chown=65532:65532 /app/dist ./dist
COPY --from=builder --chown=65532:65532 /app/node_modules ./node_modules

USER 65532:65532

EXPOSE 8080

CMD ["dist/server.cjs"]
