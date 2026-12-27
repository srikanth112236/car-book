# Multi-stage Dockerfile for NestJS API (build context: repository root)

# Stage 1: Build phase
FROM node:24-alpine AS builder
WORKDIR /repo/car-rental-backend

# Copy dependency manifests
COPY car-rental-backend/package*.json ./
RUN npm ci

# Copy shared contracts and backend source code
COPY wheelhouse-shared /repo/wheelhouse-shared
COPY car-rental-backend/tsconfig*.json car-rental-backend/nest-cli.json ./
COPY car-rental-backend/src ./src

RUN npm run build

# Stage 2: Production runtime phase
FROM node:24-alpine AS runner
WORKDIR /app
ENV NODE_ENV=production

COPY car-rental-backend/package*.json ./
RUN npm ci --only=production

COPY --from=builder /repo/car-rental-backend/dist ./dist

# Create uploads directory
RUN mkdir -p uploads && chown -R node:node /app

USER node

EXPOSE 4000
CMD ["node", "dist/car-rental-backend/src/main.js"]
