# Car Rental Management System --- Separate Applications Build Pack

## Architecture Decision

This project is NOT a monorepo.

Build and deploy three completely separate applications:

``` text
car-rental-backend/
car-rental-frontend/
car-rental-mobile/       # FUTURE — do not build now
```

The backend exposes versioned APIs. The web frontend consumes those
APIs. The future React Native mobile application will consume the same
APIs.

## Current Scope

Build NOW: - Backend API - Web frontend - Customer portal inside the web
frontend, if desired as a separate route/application experience

Do NOT build the mobile application now.

Prepare the API and authentication architecture so a future mobile app
can be added without changing business logic.

## Business

This is a private, self-hosted car rental / chauffeur company management
system.

The company uses its own website to collect leads. It is not a public
marketplace.

Core lifecycle:

Lead → Customer → Booking → Vehicle/Driver → Ride → Payment → Invoice →
Review → Rewards/Referral

## Recommended Stack

### Backend

-   Node.js
-   NestJS
-   TypeScript
-   MongoDB
-   Mongoose
-   Redis
-   BullMQ
-   Socket.IO
-   JWT / refresh tokens
-   Swagger/OpenAPI

### Frontend

-   React
-   Vite
-   TypeScript
-   React Router
-   TanStack Query
-   Zustand only where needed
-   React Hook Form
-   Zod
-   Tailwind CSS
-   shadcn/ui
-   Framer Motion
-   TanStack Table
-   Recharts
-   Socket.IO client

### Future Mobile

-   React Native
-   TypeScript
-   Same backend APIs

## Deployment

Each application has its own repository, package.json, environment,
build and deployment process.

Example:

``` text
Backend Server
  └── car-rental-backend

Web Server
  └── car-rental-frontend

Future Mobile
  └── car-rental-mobile
```

The backend is the source of truth.

## Development Order

1.  Backend foundation
2.  Backend auth/RBAC
3.  Backend CRM
4.  Backend bookings/pricing
5.  Backend fleet/drivers/operations
6.  Backend finance
7.  Backend rewards/referrals
8.  Backend notifications/reports
9.  Backend settings/feature flags
10. Frontend foundation
11. Frontend authentication/RBAC
12. Frontend CRM
13. Frontend booking operations
14. Frontend fleet/drivers
15. Frontend finance/rewards
16. Frontend customer portal
17. Frontend reports/settings
18. Integration testing
19. Production deployment

## Important

Never duplicate business rules in frontend and backend.

Frontend displays and requests. Backend validates and decides.
