# Production Dockerfile for Brussels Big Bike Count (bbbc-backend)
FROM node:22-alpine@sha256:83d923b3c7447fd998cbada9d918d67f64efc7375a104f4ce681f0e8cd496400 AS builder

WORKDIR /app

# Install dependencies cleanly without running lifecycle scripts
COPY package*.json ./
RUN npm ci --ignore-scripts

# Copy source and build client (dist/) + server (dist-server/) separately
COPY . .
RUN npm run build && npm prune --omit=dev

# Production runtime stage (distroless, nonroot, zero shell)
FROM gcr.io/distroless/nodejs22-debian13:nonroot@sha256:985b7a195968208e02e7af9713e0941b395b71a0cc861f218991076a73a28533 AS runner

WORKDIR /app

ENV NODE_ENV=production
ENV PORT=8080

COPY --from=builder --chown=65532:65532 /app/package*.json ./
COPY --from=builder --chown=65532:65532 /app/dist ./dist
COPY --from=builder --chown=65532:65532 /app/dist-server ./dist-server
COPY --from=builder --chown=65532:65532 /app/node_modules ./node_modules

USER 65532:65532

EXPOSE 8080

CMD ["dist-server/server.cjs"]
