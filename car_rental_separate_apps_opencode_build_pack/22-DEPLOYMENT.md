# Separate Deployment Guide

## Backend

Deploy `car-rental-backend` independently.

Production components:

``` text
Nginx / Load Balancer
        ↓
NestJS API
        ↓
MongoDB
Redis
Object Storage
```

## Frontend

Build separately:

``` text
npm run build
```

Serve static files through Nginx or a static hosting layer.

Configure:

``` env
VITE_API_URL=https://api.example.com/api/v1
```

## Domains

Recommended:

``` text
app.example.com
api.example.com
```

Future:

``` text
mobile app → api.example.com
```

## CORS

Backend allowlist must contain the real frontend domain.

Never use wildcard CORS in production unless there is a documented
reason.

## Backups

Schedule MongoDB backups. Document restore procedure. Test restores.

## Updates

Backend and frontend can be released independently.

If an API-breaking change is required: - introduce a new API version -
migrate frontend - maintain compatibility during transition

## Future Mobile

React Native application will be a third independent repository:

``` text
car-rental-mobile/
```

It consumes:

``` text
https://api.example.com/api/v1
```

No backend duplication.
