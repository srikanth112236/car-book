# Backend Phase 01 --- Foundation

## Repository

Create a standalone repository:

``` text
car-rental-backend/
```

No frontend code.

## Setup

Use: - NestJS - TypeScript strict mode - ESLint - Prettier - Jest -
environment configuration - API versioning

## Infrastructure

Connect: - MongoDB - Redis

Create:

``` text
GET /api/v1/health
GET /api/v1/health/ready
```

## Core

Implement: - configuration - logging - global validation - global
exception filter - security headers - CORS - rate limiting - request
correlation ID - Swagger/OpenAPI

## Environment

Create `.env.example`:

``` env
NODE_ENV=development
PORT=4000
WEB_URL=http://localhost:5173
MONGODB_URI=
REDIS_URL=
JWT_ACCESS_SECRET=
JWT_REFRESH_SECRET=
JWT_ACCESS_EXPIRES=15m
JWT_REFRESH_EXPIRES=30d
STORAGE_PROVIDER=azure
STORAGE_REQUIRED=azure
AZURE_STORAGE_CONNECTION_STRING=
# or AZURE_STORAGE_ACCOUNT_NAME= + AZURE_STORAGE_ACCOUNT_KEY=
AZURE_STORAGE_CONTAINER=car-rental-media
PAYMENT_PROVIDER=
PAYMENT_SECRET=
DEEPSEEK_API_KEY=
DEEPSEEK_MODEL=deepseek-v4-flash
```

## Rules

-   Never commit secrets.
-   Never expose environment secrets to API responses.
-   Use strict DTO validation.
-   Use consistent API errors.
-   Use structured logs.

## Acceptance

Backend starts independently. MongoDB and Redis connect. Health
endpoints work. Tests pass. Production build passes.
