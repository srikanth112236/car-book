# Master Architecture

## Separate Repository Architecture

``` text
car-rental-backend/
  Independent Git repository
  Independent package.json
  Independent deployment

car-rental-frontend/
  Independent Git repository
  Independent package.json
  Independent deployment

car-rental-mobile/
  Future independent Git repository
```

## Communication

``` text
React Web
   |
   | HTTPS REST API
   v
NestJS Backend
   |
   +--> MongoDB
   +--> Redis
   +--> Object Storage
   +--> Payment Provider
   +--> Email/SMS/WhatsApp providers
   +--> Maps provider
   +--> AI provider
```

## Backend Owns

-   Authentication
-   Authorization
-   Company/branch scope
-   Booking state
-   Pricing
-   Discounts
-   Rewards
-   Referral qualification
-   Payments
-   Invoice totals
-   Availability
-   Driver assignment
-   Notifications
-   Audit logs
-   Feature flags

## Frontend Owns

-   Rendering
-   Navigation
-   Forms
-   Client cache
-   UI state
-   User experience
-   API consumption

## Future Mobile

Mobile must call the same backend API.

Do not create mobile-specific business logic that contradicts web
behavior.

## API Versioning

Use:

``` text
/api/v1
```

Example:

``` text
GET /api/v1/bookings
POST /api/v1/bookings
GET /api/v1/bookings/:id
POST /api/v1/bookings/:id/confirm
```

## Security Boundary

Every API request must be checked for: 1. authentication 2. company
scope 3. branch scope when enabled 4. permission 5. feature availability
