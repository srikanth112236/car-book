# car-rental-backend (Phases 1–10, backend complete)

NestJS + TypeScript + MongoDB + Redis-optional API. Versioned at `/api/v1`.

## Prereqs

- Node 20+
- MongoDB on `mongodb://localhost:27017/car-rental`
- Redis optional (`redis://localhost:6379`); app runs with `redis: disabled` if absent
- `DEEPSEEK_API_KEY` optional; AI endpoints degrade gracefully without it

## Run

```bash
cp .env.example .env   # edit secrets
npm install
npm run build
npm run start:dev      # or node dist/main
```

Platform SuperAdmin seeding is opt-in: set `SEED_SUPERADMIN_EMAIL` / `SEED_SUPERADMIN_PASSWORD`, or leave them unset to skip seeding. Tenant admins are created through the app (or the demo seed script). `SEED_COMPANY_ID` only supplies a fallback company for legacy/public lead endpoints.

## Verify

- `GET /api/v1/health`, `GET /api/v1/health/ready`
- Swagger: `/api/docs`
- `npm test` (pricing, booking state machine, AI output validation)
- End-to-end: `npm run test:e2e` in `../car-rental-frontend` (Playwright, system Chrome). This package has no Jest e2e config; the API/UI suite lives in the frontend.
- Realtime: Socket.IO namespace `/realtime` with `{ auth: { token } }`

## Implemented

- Phase 1: config, validation, exception filter, correlation ID, helmet, CORS,
  rate-limit, Swagger, health, `.env.example`
- Phase 2: login/logout/refresh, change/forgot/reset password, token revocation,
  login audit, users, configurable roles with `module.action` permissions,
  company + branch enforcement (401/403)
- Phase 3: leads (status machine, assign, notes, timeline), lead→customer
  conversion, customers, follow-ups, rate-limited + API-key `POST /api/v1/public/leads`
- Phase 4: packages, server-side pricing service, quotes, bookings with guarded
  state machine, vehicle/driver availability + double-booking prevention
- Phase 5: vehicles (docs, maintenance), drivers (eligible query),
  rides (Accept/Reject/Arrived/Start with OTP/Complete), dispatch board
- Phase 6: payments (server-owned amounts, idempotency, no overpay),
  refunds (permission + audit), invoices (immutable, idempotent per booking),
  discounts/coupons (eligibility + reason + total), offers
- Phase 7: reward accounts + ledger as source of truth, earn/redeem
  (balance, expiry, max-% cap, idempotency), manual adjustments, refund
  reversal, expiry job, referral lifecycle (rewards only at RideCompleted→Rewarded)
- Phase 8: domain events (idempotent bus), notifications (in-app + email/SMS/
  WhatsApp/push abstractions, retry with backoff), Socket.IO realtime,
  schedulable tasks (follow-ups, document expiry, reward expiry, review
  requests), paginated reports (bookings, revenue, leads, conversion, fleet,
  drivers, customers, rewards, referrals) with company/branch scoping
- Phase 9: company settings, branches (gated by `multiBranch` flag),
  developer-only feature flags (`features.manage`, enforced by FeatureGuard)
- Phase 10: DeepSeek provider abstraction, strict AI-output validation,
  extract/summarize/suggest endpoints that degrade without breaking flows
