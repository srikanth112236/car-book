# Load testing

Target budgets: API p95 < 300 ms, p99 < 800 ms, error rate < 0.1% at target peak.

## Read path

```bash
BASE_URL=https://staging.example.com/api/v1 \
COMPANY_ID=company_demo \
ACCESS_TOKEN=... \
k6 run infra/load/k6.js
```

## Write / concurrency gate

Before scaling, run the booking concurrency tests from the backend scripts against staging:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
BASE_URL=https://staging.example.com/api/v1 ACCESS_TOKEN=... npm run load:smoke
```

100 concurrent booking writes (creates + cancels each booking):

```bash
k6 run infra/load/k6-concurrent-bookings.js \
  -e BASE_URL=https://staging.example.com/api/v1 \
  -e LOAD_EMAIL=... -e LOAD_PASSWORD=... -e VUS=100
```

1,000 realtime sockets (run from the frontend so `socket.io-client` resolves):

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend
SOCKET_URL=https://staging.example.com ACCESS_TOKEN=... SOCKET_COUNT=1000 \
  npm run load:sockets
```

Chaos and cross-tenant penetration:

```bash
cd car_rental_separate_apps_opencode_build_pack/car-rental-backend
CHAOS_BASE_URL=... CHAOS_EMAIL=... CHAOS_PASSWORD=... npm run chaos:drill
PEN_BASE_URL=... PEN_A_EMAIL=... PEN_A_PASSWORD=... PEN_B_EMAIL=... PEN_B_PASSWORD=... npm run pen:cross-tenant
```

Full pass criteria and the manual Redis/worker-down steps are in
`car_rental_separate_apps_opencode_build_pack/docs/WEEK5-PRODUCTION-READINESS.md`.

Do not sign off on production readiness from a read-only smoke test. Require the
100-booking gate, the 1,000-socket gate, the duplicate-retry drill and a clean
cross-tenant run.
