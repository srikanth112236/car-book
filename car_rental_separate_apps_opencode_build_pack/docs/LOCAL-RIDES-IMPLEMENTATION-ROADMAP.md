# WheelHouse Local Rides (Ola / Rapido / Uber style) - Implementation Roadmap & Decision Spec

Date: 20 Dec 2026
Status: Strategy + engineering delivery plan. No code changes yet.
Scope: Local, on-demand, intra-city passenger rides only, plus the commission, payment-mode, ledger, settlement and pass rules from the Payments/Commission/Settlement spec.

---

## 1. Scope lock

### In scope (local ride-hailing only)

- Vehicle classes: Bike (bike taxi), Auto / 3W, Car Hatchback (Mini), Car Sedan (Prime), Car SUV, later local Tempo. No buses, trucks, JCB, trailers, equipment, self-drive rentals, or outstation.
- On-demand point-to-point rides inside a city/pincode zone: pickup pin -> drop pin, upfront locked fare, driver matching, OTP handover, live tracking, end-of-ride payment.
- Commission: marginal daily slabs 15% / 12% / 10%, Rs 3 customer platform fee, Rs 99/month customer pass.
- Payment modes: in-app online (UPI/card/netbanking), company dynamic QR, cash / personal QR with dues.
- Enforcement: 40% online rule, negative-credit soft/hard caps, first-priority auto-offset of dues, slab abuse guardrail.
- Settlement: gateway split settlement (Razorpay Route style), linked accounts, on-hold until drop OTP, T+1/T+2 default, optional instant payout with fee.
- Zone/city activation config per tier (Tier 1/2/3 capability flags), permit flags, payment methods, cancellation policy.

### Out of scope for this build (reuse existing or defer)

- Marketplace self-drive/chauffeur rentals, one-way intercity rides (`marketplace/rides`), hyperlocal delivery (`delivery`), bus/truck/JCB/trailer/equipment, multi-city org accounts, bulk booking, corporate billing, localized languages, partner API.
- Delivery vertical already built stays as-is; only shared primitives are extracted/reused.
- No microservices, no Kafka on day one, no surge pricing, no multi-stop rides, no native app in phase 1.

### Important clarification

`marketplace/rides` in the repo is scheduled one-way intercity per-seat listing/booking, not on-demand local ride-hailing. Local ride-hailing is a new domain. Do NOT extend `marketplace/rides`; build `rides` on top of the proven delivery dispatch/finance machinery.

---

## 2. Current-state audit (what exists, what is missing)

Verified from the source tree on 20 Dec 2026. Working tree has uncommitted changes across many files; commit or isolate before starting.

| Area | Exists today | Evidence | Gap for local rides |
|---|---|---|---|
| Zones / pincodes | `servicezones`: zoneId, companyId, city, pincodes, polygon, bbox, maxRoadKm (<=40), vehicleClasses, cutoff, timezone, active, allowApproximateDistance | `delivery/admin/schemas/service-zone.schema.ts` | No tier, no ride classes, no paymentMethods, no cancellation policy, no permit flags, no service hours, no commission rule, no supply readiness threshold |
| Pincode / geo | 19,586 pincodes, H3 res-8 cells, Haversine + provider routing abstraction with fail-closed prod behavior | `delivery/geo`, `delivery/providers`, `marketplace/locations` | Candidate lookup is delivery-shaped; no Redis GEO hot-path presence yet |
| Rider identity / KYC / docs | Separate rider auth, bearer guard, KYC, documents/expiry, vehicles, availability, heartbeat, device sessions | `delivery/auth`, `delivery/riders`, `delivery/kyc` | Vehicle classes are DELIVERY classes (2W/3W/TEMPO/MINI_TRUCK/TRUCK); no passenger categories/seats/AC; no passenger permit checks |
| Rider subscriptions | Daily/weekly/monthly plans, catalog/admin, subscription lifecycle, invoices, quota/fair-use, priority weight, optional commissionRate field | `delivery/subscriptions`, `rider-plan.rules.ts` | Plans assume active subscription gates dispatch; `commissionRate` is stored but NOT applied in quote/earning path; no hybrid "pass OR low commission" earnings model |
| Dispatch | H3 candidate grouping, weighted score (road ETA, heading, capacity, rating, acceptance, completion, subscription priority, idle fairness, zone familiarity), waves 0-15s/2km, 15-35s/5km, 35-60s/10km, sequential/micro-batch offers, TTL, backhaul rules | `delivery/dispatch/*` | Hard-coded to delivery jobs/vehicle classes; needs ride eligibility, ride classes, re-match policy, no per-ride acceptance constraints yet |
| Zero double-booking | Redis lock + conditional DB update + unique partial indexes + assignment lease + clean 409s | `delivery/dispatch/dispatch-accept.service.ts`, `rider-lock.service.ts`, schemas | Reusable pattern, must be replicated/applied to ride + driver + vehicle (one active ride per driver; vehicle lock) |
| Job lifecycle | Full state machine: quoted -> booked -> searching_rider -> assigned -> en_route_pickup -> arrived_pickup -> picked_up -> in_transit -> arrived_drop -> delivered -> closed + cancel/RTO/dispute/refund | `delivery/jobs/delivery-job-state.ts` | Ride states are close but terms/transitions differ (arrived pickup, OTP verified, in progress, arrived drop, payment pending, completed/cancelled/no-show); needs its own state machine |
| OTP / proof / geofence | Pickup/drop OTP, handover proof photos, geofence <=100m arrival, safety events, dispute flow | `delivery/otp`, `delivery/proof`, `delivery/riders`, `delivery/disputes`, `delivery/safety` | Reusable; add ride-specific proof/photo requirements (vehicle/driver selfie optional), share link |
| Quote / pricing | Quote engine with base, per-km, min km, weight/volume slabs, loading/helper, fragile/cold-chain, night fee, tax, flat `commissionPct`, rider payout preview, HMAC-signed quote token with TTL (default 300s, max 3600s), one-use quote persistence | `delivery/quotes/quote-engine.ts`, `delivery-quote.service.ts` | No ride fare components (per-minute, min fare, pickup dead-mile, waiting, night multiplier), no rate-card versioning, no route-level commission slabs, no pass effect |
| Rider ledger | Append-only ledger: job_earning, incentive, penalty, reversal, payout, adjustment; signed amounts; unique `(riderId, referenceType, referenceId, type)`; materialized `ledgerBalance`, lifetime totals | `delivery/finance/rider-ledger.service.ts`, `rider-finance.rules.ts` | No `commission`, `platform_fee`, `cash_due`, `settlement`, `payout_fee`, `pass` entry types; no dues/negative balance semantics; commission is pre-deducted from payout preview, not tracked as its own debit; amounts in rupees not paise |
| Rider payouts | Admin-created payout batches; bank/UPI; generic HTTP payout adapter; dev no-op / prod fail-closed; reconciliation + CSV | `delivery/finance/rider-payout.*`, `rider-payout.adapter.ts` | No automatic T+1/T+2 settlement, no instant payout, no dues auto-offset, no per-ride transfer, no gateway split |
| Payments | Payment provider interface; Razorpay orders/webhook verify/refund; dev no-op, prod fail-closed; delivery booking payment intent + ledger stub; COD collection + generic UPI QR adapter (dev/live HTTP) | `delivery/providers/razorpay-payment.provider.ts`, `delivery/payments/*`, `delivery/cod/*` | No Razorpay Route linked accounts, split at capture, transfer on_hold/release, transfer webhooks; no dynamic per-ride QR tied to bookingId with voice chime; no end-of-ride payment mode selection; no cash dues capture |
| Realtime / push | WS gateway with sequence numbers, resume buffer, Redis pub/sub, SSE/poll fallback contract, tracking tokens, rider notifications/reminders, push providers (dev/live) | `delivery/realtime/*`, `delivery/tracking/*`, `delivery/notifications/*` | Reusable; add ride channels and ride-specific events |
| Idempotency / outbox / audit | Idempotency interceptor + records, transactional outbox, audit chain, metrics/observability | `delivery/idempotency`, `common/outbox`, `common/audit` | Reusable foundation |
| Rider app UI | PWA rider workspace: auth, availability, job flow, offer card, docs, earnings, plans, support, active job panel | `features/rider/**` | Copy is delivery-centric; needs ride offer, pickup/drop OTP, end-ride payment choice, dues/slab/online-ratio UI |
| Admin ops UI | Delivery live ops, rider directory, rider payouts, rider plans | `features/delivery-admin/**` | Needs ride live ops, ride pricing/rate cards, zone capability config, settlement exceptions |
| Customer app | Public marketplace + customer portal for rentals/bookings; no local ride booking, fare estimate, matching, live ride map, payment, rating | `features/marketplace`, `features/customer*` | Entire local ride customer flow missing |
| Codebases | `marketplace/rides` = one-way intercity; `delivery` = 243 source files / 58 spec files; subscriptions = rental/monthly plans, not Rs 99 ride pass | — | No local ride module at all |

### Bottom line

- Ready to reuse: rider onboarding/KYC, dispatch pattern (waves, locks, leases, scoring), realtime tracking, notification stack, OTP/proof, quote token pattern, ledger pattern, idempotency, outbox, audit.
- Missing and must be built: local ride domain (state machine, ride classes, ride fare engine, quotes, request/accept/cancel, end-ride payment selection), marginal slab commission, Rs 3 fee, dues ledger semantics, 40% online rule, negative caps, auto-offset, Razorpay Route split settlement with linked accounts + on-hold/release, instant payout, customer Rs 99 pass, ride zone capability config, customer and rider ride UIs.
- Stored-but-not-wired: rider plan `commissionRate` does not affect quote or earning computation in the files inspected.

---

## 3. Architecture decisions (simple, robust, scalable)

### 3.1 Build one shared mobility core, not a second delivery clone

Keep the modular monolith (NestJS) and introduce a `rides` domain that reuses extracted shared primitives rather than copying 243 delivery files.

Recommended module map:

- `rides/` - ride request, ride state machine, ride lifecycle controllers/services, cancellation, waiting, pickup compensation, ride events.
- `mobility-pricing/` - pure fare math + rate cards + fare snapshots + signed quote token (new, does not touch delivery pricing).
- `mobility-dispatch/` - extract generic eligibility, candidate selection, scoring, wave policy, offer lifecycle, locks, leases from `delivery/dispatch`; both delivery and rides call it. Keep delivery behavior unchanged via feature parity tests.
- `mobility-ledger/` - new append-only money ledger in integer paise with entry types covering fare, commission, platform fee, cash dues, settlement/payout, fees, reversals. Delivery can keep its current ledger; do not big-bang migrate it.
- `settlements/` - gateway split instructions, linked accounts, holds/releases, payout batches, settlement reconciliation, dues offsetting.
- `ride-zones/` - zone capability config (tier, classes, payment methods, policies, permits, supply readiness).
- `passes/` - customer Rs 99/month pass, entitlements, usage counters, purchase via existing payment provider.
- `rides-realtime/` - reuse `delivery/realtime` gateway/presence patterns with ride channels, or generalize gateway to channel names `ride:{id}`, `driver:{id}`, `zone:{id}`.

Why not microservices now: single team, shared DB, no need to pay network/distributed-tx cost at pilot scale. Design boundaries so dispatch workers, realtime gateway, payment webhook consumer, and settlement worker can be split into separate deployables later without code rewrite. This is the "simple now, scalable later" path.

### 3.2 Money and time conventions (lock before coding)

- Store all new money as integer paise (`...Paise`) to avoid float drift. Convert to rupees only at API/UI boundaries. Existing delivery code uses rupee round2; keep at boundaries and do not mix inside a single calculation.
- Rounding: compute line items in paise, half-up only at defined points; final amounts integer paise. Commission rounded once from commission base, recorded on the immutable ride financial record.
- Day boundary for slabs: IST (UTC+5:30, fixed). "Ride day" = IST calendar day 00:00-23:59. Slab counter keyed by `(riderId, istDayKey)`.
- Commission base (define once, put in code + CA note): driver fare components = base fare + distance + time + night + waiting + pickup compensation + extra stops. Exclude customer platform fee, GST/taxes, tolls/parking pass-through, and pass discounts. Commission = round(commissionBase * slabRate).
- No hidden fees, no post-booking tip prompts, no mid-checkout price changes. Quote token is immutable and expiring.

### 3.3 Invariants that must never break (test them explicitly)

1. One ride has at most one active assignment; one driver has at most one active ride; one vehicle has at most one active ride.
2. Offer acceptance is atomic under concurrency; losers get 409; no double assignment, no double fare.
3. A quote token is single-use, HMAC-verified, TTL-bound, and binds fare snapshot + zone + rate card version + user.
4. A ride completion writes exactly one immutable fare/commission/fee record. Replaying completion, webhooks, or events never creates duplicate ledger entries (unique idempotency key per reference+type).
5. Slab number is assigned exactly once per completed ride per driver per IST day; rate is locked at completion and never retroactively changed.
6. Ledger sum for a rider equals materialized balance; reconciliation job asserts zero drift (with an allowlisted exception report).
7. Online-only dispatch gate and negative caps cannot be bypassed by cached state: eligibility is rechecked at offer creation and at accept time.
8. Payments: only a verified, deduplicated, amount-matching webhook (or explicit cash collection action) changes payment state. Dev/stub providers never mark money as paid.
9. Fail closed in production for routing/payment/payout when required providers are missing; label approximate distances/ETAs clearly.
10. No fabricated GPS/ETA/availability; stale heartbeats disqualify dispatch.

---

## 4. Local ride product rules (exact behavior to implement)

### 4.1 Vehicle classes and eligibility

- `BIKE` (bike taxi), `AUTO` (3W), `CAB_MINI` (hatchback), `CAB_PRIME` (sedan), `CAB_SUV`. Optional later: `TEMPO_LOCAL`.
- Zone capability lists enabled classes. Driver eligibility: active plan/low-commission mode, valid KYC + documents (DL, RC, insurance, PUC, permit where required, vehicle class match), zone covered, online + fresh heartbeat, `activeRideCount == 0`, not in cooldown/suspension, payment policy compliance (see 4.5), and for cash: dues headroom (see 4.6).
- Auto must be permitted in state/zone (`localPermitFlags`).

### 4.2 Fare formula (all-in upfront)

```
Fare subtotal (driver earnings base)
  = max(minFare, baseFare + max(roadKm, minKm) * perKm + max(durationMin, minDurationMin) * perMin)
  + nightMultiplier applied to (base + distance + time) inside configured night window
  + waitingCharge (after free grace, geofence-verified)
  + pickupCompensation (max(0, pickupRoadKm - freePickupKm) * pickupPerKm, if enabled)
  + extraStopFees (later)

Customer charge
  = Fare subtotal
  - passDiscount (if any, e.g., fee waiver only; do not discount fare unless configured)
  + customerPlatformFee (Rs 3, waived for active pass up to quota)
  + GST/taxes per configured tax rules
  + tolls/parking pass-through (declared or actual with proof)
```

- Rate card per `(zoneId or city tier, vehicleClass)`, versioned (`rateCardId`, `version`, effectiveFrom/To). Quote stores full snapshot.
- Road distance/duration from routing provider; if unavailable in production, fail closed unless zone explicitly allows labelled approximate fallback (same policy as delivery).
- Driver payout preview = Fare subtotal (incl. pickup comp, waiting) - commission. Platform fee and GST are not driver earnings.
- Dead-mile pickup: free up to 2 km; beyond that Rs 3-5/km (configurable, funded either as customer line item or platform subsidy; decide per zone, default transparent customer line item beyond threshold).
- Waiting: free grace 5 min after geofence arrival, then per-minute rate; requires arrival geofence evidence.
- Cancellation matrix: no customer fee if driver has not moved toward pickup for 3+ min or is moving away (GPS evidence); otherwise configured fee per stage. Driver cancellation after accept affects acceptance/cancel-score, cooldown/penalty per policy. All evidence logged.

### 4.3 Commission, fee, pass

- Marginal slab per completed ride per driver per IST day:
  - rides 1-10: 15%
  - rides 11-20: 12%
  - rides 21+: 10%
- Never retroactive. If a ride is refunded/disputed after completion, write reversal entries; do not rewrite the original. If ride is cancelled before completion, no commission.
- Abusive-cash guardrail (spec): drivers with unpaid dues or flagged for demanding personal QR stay on 15% slab and ONLINE_ONLY until cleared. Implement as an eligibility override stored on rider compliance state with reason + audit.
- Rs 3 customer platform fee per ride (online or cash), waived for pass holders up to 40 rides per calendar month (IST). Track usage per pass period.
- Pass (Rs 99/month): fee waiver 40 rides; 2 zero-penalty cancellations; Rs 100 coupon on one eligible rental > Rs 1,500 (hook into existing rental coupon/booking); free delivery insurance up to Rs 2,000 (hook to delivery); surge cap waiver up to 1.2x (only if surge exists; launch has no surge). Purchase/renewal via payment provider; entitlements server-enforced.

### 4.4 Payment modes and the ledger model

End-of-ride customer charge `T = fareSubtotal - discounts + platformFee + tax + passThrough` (driver entitlement `E = fareSubtotal - commissionC`).

Modes:

1. In-app online (UPI/card/netbanking) via payment provider, and
2. Company dynamic QR generated in rider app, bound to `rideId` + amount + TTL, paid into gateway, confirmed by signed webhook with voice chime event on rider device. Never show/encourage a personal QR; customer app warns if amount/fare doesn't match and ties pass/dispute perks to online/company QR.
3. Cash / personal QR: rider collects `T` directly.

Ledger rules (new paise ledger, one immutable `ride_financial` record per completed ride carrying Fare subtotal, commission rate/slab number, commission, platform fee, tax, total, payment mode, net E, gateway/provider refs):

- Completion always records fare revenue and commission. For driver balance:
  - Online/split: rider payable increases by `E` (unsettled), then gateway split settles (see 4.7): platform share = `C + P + duesOffset`, rider transfer = `E - duesOffset`. If unsettled, `E` remains as withdrawable/payable.
  - Cash/personal QR: rider holds `T`; rider owes `C + P` -> debit dues `C + P`. Net economic result equals `E` in rider's pocket, platform owed `C + P`, zero money in platform current account.
- First-priority auto-offset: any incoming online/QR settlement for a rider first reduces outstanding dues before releasing net to rider bank. Dues are also cleared by explicit rider top-up/repayment.
- Refunds/cancellations: reversing ledger entries only, never edits. Customer refunds from gateway; if rider already paid, negative balance/dues.

### 4.5 40% online rule

- Track rolling window of completed rides (recommend last 10, with a minimum sample before enforcement, e.g., first 10 rides grace or contract-level config).
- Ratio = online+companyQR rides / completed rides in window.
- If ratio < 40% -> rider payment policy switches to `ONLINE_ONLY`: dispatch only offers rides where customer pays online/company QR; cash mode disabled at end-ride until ratio recovers.
- Recovery: recompute after each completed online ride; use hysteresis (e.g., restore full mode at >= 45%) to avoid flip-flopping. Never mutate historical rides.
- Also expose daily and rolling ratio in rider earnings/plan UI with clear explanation.

### 4.6 Negative-credit caps

- Bike/Auto: soft warning around -Rs 100, hard pause at -Rs 150 dues.
- Cab/Tempo/commercial: soft -Rs 250, hard -Rs 350 dues.
- Soft: notify rider, keep dispatch but warn.
- Hard: no new dispatch/offers until dues below threshold; before allowing CASH mode, estimate this ride's `C + P` and block cash if it would exceed hard cap (must pay online). All thresholds configurable per zone/tier.
- Caps apply to `duesPaise` (negative balance), measured immediately after completion and before each offer.

### 4.7 Split settlement and payouts

Target architecture (Razorpay Route or equivalent split-settlement provider):

- During onboarding create a Linked Account for each rider with verified bank/UPI.
- On online/QR payment capture: create payment, compute final split from ride financial record + dues, hold transfer (`on_hold`) until drop OTP/completion verified, then release transfer. Platform share goes to WheelHouse account; rider share goes to linked account; rider dues offset inside the split.
- Standard settlement follows gateway cycle (T+1/T+2 per account terms, no extra fee). Optional same-day/instant settlement with provider fee passed only to riders who choose it (e.g., flat Rs 3-5, or 1 free instant payout/day above Rs 300 with clean dues + >=40% online). Record fee as separate ledger entry; never deduct it from dues offset incorrectly.
- Webhooks: payment captured, transfer created/processed/failed/reversed, settlement processed. Verify signatures, dedupe by event id, persist raw event hash, process idempotently via queue/outbox, reconcile daily against ledger.
- Refunds/disputes after settlement: create reversal/transfer reversal or adjust next settlement; never edit original entries; show negative balance if needed.

Compliance gate (must be explicit, not hand-waved):

- Razorpay Route requires RBI PA eligibility (turnover threshold like Rs 40 lakh domestic in current/previous FY per provider policy + use-case approval). Until approved, do NOT pool customer fares into the company current account. Launch options:
  a) Pilot with prepaid online only (customer pays before/at booking; gateway settlement to platform account until Route is live) + no cash mode; or
  b) Wait for Route/PA eligibility before enabling cash/personal QR at scale.
- Finance/CA must sign off: commission is platform revenue; GST on commission/platform fee; TDS/TCS where applicable; invoices/credit notes to riders; GST treatment of fare if platform acts as aggregator vs facilitator under state rules; Motor Vehicle Aggregator Guidelines base fare/80% payout rules; state permit rules for bike taxi/auto.
- No manual payout of rider fare share from the company current account as a long-term pattern; batch payout adapter is allowed only where legally reviewed (e.g., pilot/tenant-owned fleet model).

---

## 5. Scale design: from pilot to 1,000,000 rides/day

### 5.1 Load math (order of magnitude)

- 1M rides/day = ~11.6 rides/s average; peak 4-6x = ~50-70 rides/s, ~100-300 quote requests/s, ~10-40 accepts/s.
- Active drivers during peak: assume 15-30% of 1M daily rides happen in peak 2-3 hours, rides per driver-hour ~2-3 => 50k-150k active drivers. GPS heartbeats every 2-4s during trip, 15-30s idle => 50k-300k location updates/s at the top end.
- 100k-500k concurrent customer/driver WebSocket connections.
- Ledger/financial records: 30M rides/month max, 2-6 entries each (90M-180M rows/month) -> needs archival strategy, not just indexes.

### 5.2 What must be true at that scale

1. Location hot path must NOT write to MongoDB per ping. Redis (Cluster) GEO/H3 presence per city/zone with TTL; persist sampled snapshots to Mongo/TSDB only for audit/tracking history; active trip route points stored append-only with TTL/partition.
2. Dispatch must be event/queue driven and sharded by city/zone. Offers created/expired via delayed queue (Redis sorted set or stream) with lease timers, not DB polling loops.
3. Candidate matching: Redis geo radius + cached eligibility bit/state (online, class, payment policy, caps, active ride flag, cooldown) -> top 10 -> routing ETA only for finalists -> weighted score -> waves. Cache zone configs/rate cards in memory/Redis with versioned invalidation.
4. One shared dispatch/ledger/realtime core, with idempotency and outbox. No per-service divergent locking.
5. Data partitioning:
   - Rides/jobs: shard by zone/city first; when a single cluster is saturated, shard by hash(zoneId) or company/tenant boundaries. Keep `rideId` globally unique with embedded zone/date prefix or ULID.
   - Ledger: append-only, indexes `(riderId, occurredAt)` and unique idempotency; single-writer per rider via partitioned queue/actor or atomic `$inc` + unique constraint; monthly archive collections after retention (keep 8 years for finance per policy, hot 6-12 months).
   - Events/outbox: TTL for consumed, partition by topic/zone; move to Kafka/Redpanda/NATS JetStream when outbox volume or multi-consumer needs justify (Phase 8), keeping outbox as source of truth.
6. Realtime: stateless WS gateway pods behind LB; Redis Pub/Sub (cluster/sharded channels by ride/zone) or NATS; sequence numbers in Redis with short TTL; SSE/poll fallback. Sticky not required if session resume tokens are used.
7. Payments/payouts: webhooks acked fast and enqueued; workers process idempotently; rate-limit and retry with DLQ; settlement daily batch + intraday reconciliation; provider calls outside DB transactions.
8. Routing: Haversine prefilter; cache route ETA short TTL; provider budget guard; self-hosted OSRM/Valhalla at scale; batch or async re-score to avoid per-dispatch provider fan-out.
9. Observability/SLOs: p95 quote < 300ms, p95 accept < 250ms, dispatch match p95 < 30-60s in dense zones, WS delivery lag p95 < 2s, zero double-booking, ledger drift zero, webhook processing lag < 5s, payment success dashboards, SLO alerts, on-call runbook.
10. Deployment: stateless API pods; separate worker deployments (dispatch scheduler, offer expiry, payment webhook, payout/settlement, notification, reconciliation, archive); blue/green or rolling with feature flags; circuit breakers for providers; Redis cluster + Mongo replica set with backups/restore drills.

### 5.3 Scaling stages (progressive, no premature rewrite)

- Stage A (pilot, < 10k rides/day): single NestJS app + Mongo replica set + Redis (single or managed) + existing queue. Outbox + workers in same codebase. One city/zone cluster.
- Stage B (10k-200k rides/day): Redis GEO presence + dispatch workers separated; WS gateway pods scaled; Mongo indexes + read preference/archival; queue workers for webhooks/settlement; rate limiting; load tests at 10x current peak.
- Stage C (200k-1M+ rides/day): Kafka/Redpanda or NATS JetStream events partitioned by city/zone; Redis Cluster; Mongo sharding by zone/hash for hot collections (rides, events, locations) and possibly move ledger to a dedicated ledger store; independent autoscaling of dispatch, WS, payment workers; multi-region/DR for read surfaces and backups; active-active only where needed (payments/ledger single-writer per partition).

---

## 6. Phase-by-phase roadmap (small chunks, explicit checks)

Rules for every phase:

- Each chunk = 1 PR, 1-3 days, tests included, behind a feature flag (`RIDES_ENABLED` / zone-level flag).
- No phase starts until previous phase gate passes in staging/production-like env.
- Every phase ends with: quality gate (typecheck/lint/unit/integration/E2E where applicable), migration/index manifest update, docs update, rollback check with flag off, and named sign-off where external dependency applies.
- "Done" means code + tests + observability + runbook note + no regressions in existing delivery/marketplace suites.

### Phase 0 - Alignment, safety rails, contracts (approx 3-5 days)

**Status (20 Dec 2026):** paise convention, commission base, domain/state machine, API contract (57 operations / 50 paths / 66 schemas + generated OpenAPI; Phase 5.1), RBAC matrix and Razorpay Route/finance compliance gate rules are **locked in code and docs**:
- `docs/rides/PHASE0-DECISIONS.md`
- `docs/rides/API-CONTRACTS.md`
- `docs/rides/PAYMENTS-AND-ROUTE-COMPLIANCE.md`
- `car-rental-backend/src/rides/contracts/*`, `src/rides/security/ride-rbac.matrix.ts`, `docs/rides/openapi-rides.json`
- Verification: `npx jest --runInBand "src/rides"` -> 2 suites / 33 tests; `npx tsc --noEmit`; `npx eslint "src/rides/**/*.ts" --quiet`.

**P0.1 status (20 Dec 2026): COMPLETE.** Branch `feat/local-rides` created; pre-existing marketplace/delivery work committed separately (`4315b64`), Phase 0 lock committed (`d1e48e9`), stray duplicate removed, `.impeccable/` review screenshots ignored. Baseline captured in `docs/rides/PHASE0.1-BASELINE.md`: backend 211 suites / 1,490 tests, frontend 50 files / 237 tests, backend build + TS + rides lint green. Playwright E2E / load tests not re-run in this pass.

**P0.2 status (20 Dec 2026): COMPLETE.** Seven ADRs written under `docs/rides/adr/` (0001 scope, 0002 paise, 0003 commission base, 0004 state machine, 0005 payment/ledger/settlement flow, 0006 Razorpay Route dependency/compliance gates, 0007 feature flags/auth/rollout) with index README. `src/rides/contracts/ride-adr.spec.ts` fails if ADRs lose required sections or drift from locked code constants (statuses, ledger types, payment modes, settlement modes, flags, admin permissions).

**P0.3 status (20 Dec 2026): COMPLETE.** API contract is defined in the route manifest + OpenAPI plus real class-validator DTO classes (`common.dto.ts`, `ride.dto.ts`, `rider-ride.dto.ts`, `admin-ride.dto.ts`, `dto-registry.ts`, `index.ts`), generated from class-validator metadata (52 ops / 46 paths / 57 schemas, version/correlation headers, expanded query params, required idempotency headers on mutations), error catalogue in `docs/rides/ERROR-CATALOGUE.md` (29 codes synced to `RIDE_ERROR_CODES`), and validation tests in `ride-dto-validation.spec.ts`.

**P0.4 status (19-20 Dec 2026): COMPLETE.** Collection/index manifest + migration runner locked: `src/rides/schemas/rides-index-manifest.ts` + `rides-index-manifest.spec.ts` + `scripts/rides-migrations.js` + npm `rides:migrate:*` scripts; **14 collections / 59 indexes / 73 rollback-checked ops** including unique partial anti-double-booking indexes on active assignments (ride/driver/vehicle), ledger/settlement idempotency, one active pass per customer, quote TTL and idempotency TTL. Docs: `docs/rides/DATA-MIGRATION-PLAN.md`.

**P0.5 status (20 Dec 2026): COMPLETE -> Phase 0 fully complete.** Feature flag resolver + `RidesFeatureGuard` + `@RequireRideFlag` (`rides-feature-flags.ts`, default OFF, 503 `RIDES_DISABLED`), rider bearer auth reuse alias (`ride-rider-auth.ts` -> existing `RiderBearerGuard`), 6 `rides.*` admin permissions registered in `ALL_PERMISSIONS` and mapped to every admin route, default role seeds updated (Admin all; Dispatcher/Branch Manager/Fleet Manager `rides.ops.manage`; Accountant/Finance Manager `rides.settlements.manage`). Docs: `docs/rides/RBAC-AND-FLAGS.md`. Tests: rides + roles + feature-gate coverage = 10 suites / 72 tests green; tsc/eslint green.

**P1.1 status (20 Dec 2026): COMPLETE.** `RideZone` schema (`ridezones`, manifest-synced indexes) + pure validation/coverage rules + tenant-scoped audited admin CRUD (`/api/v1/admin/rides/zones`, `rides.zones.manage` + `RIDES_ENABLED` + `Idempotency-Key`) + public pincode/polygon serviceability (`/api/v1/public/rides/serviceability`, labelled `haversine_approx`, no fabricated ETA/availability) + reusable rides idempotency (`ride_idempotency_keys`, replay/conflict/lease) + `RideZonesModule` in `app.module.ts`. Docs: `docs/rides/ZONES-AND-SERVICEABILITY.md`. Tests: rides 13 suites / 86 tests, tsc/eslint green.

**P1.2 status (20 Dec 2026): COMPLETE.** Versioned `RideRateCard` schema (`ride_ratecards`, manifest-synced indexes) + pure validation/resolution rules (`pickActiveRateCard` zone > tier, half-open effective windows, overlap guard) + tenant-scoped audited admin CRUD (`/api/v1/admin/rides/rate-cards`, `rides.ratecards.manage` + `RIDES_ENABLED` + `Idempotency-Key`; POST with `rateCardId` creates next version, PATCH lifecycle-only, price mutations rejected) + Tier 1/2/3 presets for all 5 classes + idempotent `seed:ride-ratecards` CLI + `RideRateCardsModule` in `app.module.ts`. Docs: `docs/rides/RATE-CARDS.md`. Tests: rides 16 suites / 99 tests, tsc/eslint/build green.

**P1.3 status (20 Dec 2026): COMPLETE.** Pure fare engine `calculateRideFare` (`src/rides/pricing/ride-fare.rules.ts`): integer paise breakdown (effective base with min-fare top-up, distance beyond included km, time, IST half-open night multiplier, verified waiting after grace, dead-mile pickup compensation, extra stop, platform fee + pass waiver, tax on fare subtotal, tolls pass-through), reuses locked commission/customer-charge helpers, rejects invalid/negative/float inputs and unverified waiting (`RIDE_WAITING_NOT_VERIFIED`). Docs: `docs/rides/FARE-ENGINE.md`. Tests: 1 suite / 8 tests incl. Tier-1 BIKE worked example (subtotal 8025, total 8325, commission 1204/6821) and 500 seeded randomized invariant scenarios.

**P1.4 status (20 Dec 2026): COMPLETE.** `RideQuotesService` + `RideQuoteController` (`POST /api/v1/public/rides/quote`, public, throttled, `RIDES_ENABLED` guard): zone resolution, vehicle/payment policy checks, routing via reused `DeliveryDistanceService` with fail-closed `RIDE_ROUTING_UNAVAILABLE` unless zone `fallbackDistanceAllowed` allows labelled approximate, `maxRoadKm` 422 cap, active rate card via `pickActiveRateCard` (zone > tier, 503 `RIDE_RATE_CARD_NOT_CONFIGURED` when none), pure fare calculation, pass waiver hook, HMAC-SHA256 quote token (TTL 300s default max 600s, secret required in prod) + SHA-256 hash/immutable snapshot in `ride_quotes` (manifest-synced schema/indexes/TTL), `verifyQuoteToken`/`consumeQuoteToken` atomic one-use + `getQuoteSnapshot`, new 30th error code `RIDE_RATE_CARD_NOT_CONFIGURED`, `RideQuotesModule` in `app.module.ts`. Docs: `docs/rides/QUOTES.md`. Tests: 20 suites / 120 tests at close, tsc/eslint/build green.

**P1.5 status (20 Dec 2026): COMPLETE -> Phase 1 fully complete.** Route/zone resolver `resolveRideZoneForLocations` with explicit `PICKUP_OUTSIDE_ZONE` / `DROP_OUTSIDE_ZONE` / `DIFFERENT_ZONES` reasons + `resolveZoneByPincode`; new `RideServiceabilityService` replaces Haversine-only check with `DeliveryDistanceService` routing: exact road `distanceKm`/`durationMin` labelled `road`/`approximate:false`, approximate fallback only when zone `fallbackDistanceAllowed=true` labelled `haversine_approx`/`approximate:true`, fail-closed `ROUTING_UNAVAILABLE` 200 serviceable:false on provider error/invalid output, `MAX_ROAD_KM_EXCEEDED` on road distance > zone.maxRoadKm, `VEHICLE_CLASS_NOT_ENABLED`, `not-evaluated` on zone failures; DTO `distanceSource` widened to road|haversine_approx|routing-unavailable|not-evaluated; quote 422 errors include `reasonCode`; `RideZonesModule` imports `DeliveryAddressModule`. Docs: `docs/rides/ROUTING-AND-SERVICEABILITY.md`. Tests: rides 21 suites / 126 tests, tsc/eslint green.

**P4.3 status (20 Dec 2026): COMPLETE.** Payment webhook pipeline: `POST /webhook/rides/payment` (root-mounted, version-neutral, public with raw-body signature verification, fast `202` ack) that verifies `X-Razorpay-Signature` (raw body HMAC) or timestamped `X-Rides-Signature` (`${timestamp}.${rawBody}`, `RIDE_WEBHOOK_TOLERANCE_SEC` clamp 30–3600s; dev fallback secrets non-prod only; production missing/placeholder secret -> `503 RIDE_PROVIDER_NOT_CONFIGURED`; bad/stale signature -> `400 RIDE_WEBHOOK_SIGNATURE_INVALID`; bad JSON -> `400 RIDE_WEBHOOK_PAYLOAD_INVALID`). Durable dedupe/queue/DLQ collection `ride_webhook_events` (unique `scheme:eventId`, manifest 16 collections / 71 indexes / 87 ops) storing only bounded normalized payload + SHA-256 raw body hash (never secrets/signatures). Normalizes Razorpay nested entities and flat dev payloads; classifies captured/failed/refunded/ignored. Idempotent processor reuses `confirmOnlinePayment` (amount/currency/order/ride/intent validation, single completion + ledger post, prepaid aware); `recordPaymentFailure` appends `payment.lastFailure` without downgrading captured payments (late failure ignored `PAYMENT_ALREADY_PAID`, cash ignored); `recordPaymentRefund` records provider refund state (`refundedPaise`/`refundStatus`, intent mirror) and defers refunds arriving before capture; ledger reversals stay with the Phase 3.5 refund flow. Out-of-order errors (404 / `PAYMENT_NOT_PENDING`) defer on `RIDE_WEBHOOK_DEFER_MS`; transient failures retry with exponential backoff (`RIDE_WEBHOOK_MAX_ATTEMPTS` clamp 1–10, base clamp, lock lease); permanent validation failures and exhausted attempts dead-letter (`status: 'dead'` + `deadLetteredAt` + `lastError`) with `replay()` service method, `rides.webhook.replayed` audit and `scripts/rides-replay-webhooks.js` inspect/replay CLI. Route manifest 52 routes (payment webhook success status 202). Tests: new `ride-webhook.rules.spec.ts` (6), `ride-payment-webhook.service.spec.ts` (10), `ride-payment-webhook-state.spec.ts` (3) + wiring/schema-manifest sync; rides **62 suites / 344 tests** + tsc/eslint/build green. Docs: `docs/rides/PAYMENT-WEBHOOKS.md`. Next: Phase 4.4 cash collection flow.
**P4.4 status (20 Dec 2026): COMPLETE.** Cash collection flow: `POST /api/v1/rider/rides/{id}/cash-collected` (`RideCashCollectionConfirmDto` optional note only; `@HttpCode(200)`, `Idempotency-Key` required) calls `RidePaymentService.confirmCashCollected`. Requires `payment_pending` + verified drop OTP evidence (`dropOtpVerifiedAt` or `arrival.drop.otpVerifiedAt`; else 409 `RIDE_INVALID_TRANSITION` reason `DROP_OTP_NOT_VERIFIED`), enforces zone mode allow-list, `RIDES_CASH_MODE_ENABLED`, production settlement gate (fail-closed), ONLINE_ONLY policy and projected dues hard cap; existing `selectPaymentMode` cash branch hardened with the same drop OTP requirement. Amounts are always server-locked from the immutable fare snapshot (client amount fields rejected 400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`). Confirmation completes the ride atomically via `completeWithPayment` with immutable financial + append-only ledger postings (`ride_fare` +F, `commission` -C, `cash_collected` -T), so rider dues (`commission + platform fee + tax + pass-through`) are recorded immediately; assignment/availability released; audit `rides.payment.cash_collected` (best-effort) + existing completion audits; idempotent replay of completed cash rides; conflicting paid mode -> 409 `RIDE_PAYMENT_ALREADY_PAID`; bounded retry on concurrent change. Customer fare display: additive `lockedFarePaise` + `personalQrWarning` (`RIDE_PERSONAL_QR_WARNING`, never pay a driver personal QR, pay only the exact locked app amount) on `RidePaymentStatusDto` + `RideDto`/`toRideDto`. Route manifest 53 routes / 47 paths / 58 schemas (OpenAPI regenerated). Tests: new rules/service cases for cash confirmation, drop OTP evidence/gating, locked display/warning, client amount rejection, replay/idempotency, policy/cap/settlement fail-closed, ownership; rides **62 suites / 348 tests** + tsc/eslint/build green. Docs: `docs/rides/CASH-COLLECTION.md` (+ payment-mode/compliance/API contract updates). Next: Phase 4.5 payment UX guardrails.

**P5.4 status (21 Dec 2026): COMPLETE.** Settlement modes/payout speeds, fees, one-free-instant/day policy and rider payout UX: `docs/rides/PAYOUT-MODES-AND-FEES.md`. New pure rules `src/rides/finance/ride-payout-policy.rules.ts`: `standard` default gateway cycle (T+1/T+2 per account terms, free); optional `same_day`/`instant` with clamped env-configurable flat fees (`RIDE_PAYOUT_SAME_DAY_FEE_PAISE`/`RIDE_PAYOUT_INSTANT_FEE_PAISE`, default 500 paise each, 0..10000); configurable one-free-instant/day policy (`RIDE_PAYOUT_FREE_INSTANT_PER_DAY` default 1 clamp 0..20, `RIDE_PAYOUT_FREE_INSTANT_MIN_AMOUNT_PAISE` default 30000 = Rs 300, `RIDE_PAYOUT_FREE_INSTANT_MIN_ONLINE_SHARE_PCT` default 40, `RIDE_PAYOUT_FREE_INSTANT_REQUIRE_CLEAN_DUES` default true) with blockers `FREE_INSTANT_DAILY_LIMIT_REACHED|BELOW_FREE_INSTANT_MIN_AMOUNT|OUTSTANDING_DUES|ONLINE_SHARE_BELOW_MINIMUM`; free-ineligible instant still available with fee unless fee >= transfer (`PAYOUT_FEE_EXCEEDS_TRANSFER`) or zero transfer; availability gates require `RIDES_INSTANT_PAYOUT_ENABLED` (+ non-prod must not explicitly choose `route_split`/`prepaid_direct`; production requires `route_split_instant` + `RIDES_SPLIT_SETTLEMENT_ENABLED` + `RIDES_ROUTE_ELIGIBILITY_REF` + `RIDES_FINANCE_SIGNOFF_REF`), fail-closed `503 RIDE_SETTLEMENT_NOT_CONFIGURED` with blocker; local `400 RIDE_PAYOUT_POLICY_INVALID`. Fees layer after Phase 5.2 split/dues offset (dues offset/platform share unchanged); provider create/release pays net `riderTransfer - fee` and HTTP adapter sends `payoutSpeed|instant|sameDay` flags. `settlement_transfers` schema additions (collection + 6 indexes unchanged; manifest **17 collections / 74 indexes / 91 ops**): `payoutSpeed`, `payoutFeePaise`, `netPayoutPaise`, `freeInstantApplied`, `payoutPolicyApplied`, `payoutSpeedBlockedReason`, `payoutPolicySnapshot`, `payoutFeeLedgerEntryId`, `reversalPayoutFeeEntryId`; `RideSettlementTransferService` evaluates quotes on capture, persists blocked rows without provider calls, re-evaluates blocked policy rows at release (status-checked/no-blind-retry flow), posts `settlement_payout` net + separate `payout_fee` debit when paid, reverses both entries once on full refund; webhook/provider amount validation uses net payout; admin reconciliation/exceptions include `payout_fee` (`PAYOUT_AMOUNT_INCONSISTENT`, `LEDGER_PAYOUT_FEE_MISSING|MISMATCH|UNEXPECTED_PAYOUT_FEE`). Rider selection: additive `RidePaymentModeSelectDto.payoutSpeed` (`standard|same_day|instant`, online/QR only, default standard; cash/accelerated rejected) stored on `ride.payment.payoutSpeed` and echoed in `RidePaymentStatusDto.payoutSpeed`; accelerated speed rejected fail-closed before payment state changes; additive `RideSettlementTransferDto` fields `payoutSpeed|payoutFeePaise|netPayoutPaise|freeInstantApplied`; `docs/rides/openapi-rides.json` regenerated; contract stays **57 routes / 50 paths / 66 schemas / 33 global error codes**. Rider payout UX: `GET /rider/rides/finance/summary` `instantPayout` preserves locked legacy defaults and adds resolved config, enabled/blockers, `settlementCycle`, `modes`/`standard`/`sameDay`/`instant` options (fee, estimated fee, availability, free eligibility/blockers, threshold, online share, clean dues), `freeInstantUsedToday`/`freeInstantRemainingToday` (IST-day count from `settlement_transfers`, cancelled/reversed excluded), `cleanDues`, `onlineSharePct`, `payablePaise`, `policy`, disclosure. Tests: new rules (5), extended service (11: free instant then fee 500 + separate entries + reverse both; same-day blocked->enabled re-eval release), provider transfer flags, finance summary UX, sandbox integration (flag-off 503 with zero state change; instant select -> complete -> fee/net ledger -> admin reconcile -> full reversal) + regenerated OpenAPI/contract sync; rides **77 suites / 457 tests** + tsc/eslint/build green. Real Razorpay Route instant/same-day staging E2E, Phase 5.5 settlement report/CSV reconciliation, Phase 5.6 launch gating/manual payout and external finance/legal sign-off on payout fee/GST policy remain OPEN; accelerated payout speeds stay off by default.
**P5.3 status (21 Dec 2026): COMPLETE.** Settlement capture -> transfer `on_hold` -> release on verified drop OTP/completion, transfer webhooks, failure/retry/DLQ and refund/reversal handling: `docs/rides/SETTLEMENT-TRANSFERS.md`. New pure rules/state machine `ride-settlement-transfer.rules.ts` (`stf_<24hex>` deterministic ids, split `idempotencyKey` reuse, provider status normalization, release evidence = completion or drop OTP only, retry policy requiring provider status query before any retry with paid reconciled not re-released, reversal decisions, admin exception derivation, reconciliation with signed `ledgerDriftPaise`); `settlement_transfers` schema/model matching the already-declared 6 manifest indexes (manifest unchanged **17 collections / 74 indexes / 91 ops**; contract unchanged **57 routes / 50 paths / 66 schemas / 33 error codes**, local `RIDE_SETTLEMENT_TRANSFER_INVALID`/`RIDE_SETTLEMENT_TRANSFER_NOT_FOUND` only). Payout provider extension: `createTransfer`/`queryTransferStatus`/`releaseTransfer`/`reverseTransfer`/`cancelTransfer` on dev (non-live, never reports `paid`, `processing` only) and HTTP (GET/POST, idempotency headers, timeout, strict provider reference/company/rider/amount/status validation, 404 -> `not_found`); non-live paid result rejected (`NON_LIVE_PROVIDER_CANNOT_REPORT_PAID`). `RideSettlementTransferService`: fail-closed production split gate (`route_split*` + `RIDES_SPLIT_SETTLEMENT_ENABLED` + `RIDES_ROUTE_ELIGIBILITY_REF`) + `assertPayoutReady`; blocked/failed rows persisted with reasons for admin exceptions; release requires verified completion/drop OTP + matching immutable financial snapshot; ledger `settlement_payout` debit once when paid (idempotent `referenceId = transferId`), full reversal reverses provider + ledger once, partial refunds after transfer flagged as exceptions, un-paid transfers cancelled. Hooks: `RidePaymentService` online/QR completion settles immediately (completion verified), prepaid capture holds `on_hold` until drop OTP/completion; `RideTripService` drop OTP releases held transfer; `RideCancelService`/`RideDisputeService` reverse/cancel; `RideOpsService.getRideDetail` adds `settlement`. Webhooks: `POST /webhook/rides/settlement` (public raw-body verified, `200`, durable queue/dedupe/DLQ/replay shared with payment pipeline) with new `transfer_created|processing|processed|failed|reversed|cancelled` event kinds classified before payment substring rules, Razorpay Route transfer entity + flat normalization (`transferId`, `providerReference`), idempotent applied-event ids, stale-event downgrade protection, amount mismatch dead-lettered. Admin `RideSettlementAdminController` (`GET /admin/rides/settlements`, `/exceptions`, `POST /reconcile`) with `rides.settlements.manage` + `RIDES_ENABLED`, tenant-scoped, reconcile audited/idempotent. Tests: new rules (9), service (9), provider transfers (4), settlement webhook (4), sandbox integration (3: live linked account capture->hold->release->paid+ledger+zero-drift reconcile+duplicate webhook+full reversal; prepaid hold/release-once; release timeout -> failed -> status-checked retry) + schema-index/wiring/DTO updates; rides **76 suites / 447 tests** + tsc/eslint/build green. Real Razorpay Route staging E2E, Phase 5.4+ payout fees/instant payout, settlement report/CSV and external finance/legal sign-offs remain OPEN; cash/split settlement flags stay off until recorded.
**P5.2 status (21 Dec 2026): COMPLETE.** Pure split instruction builder + dues auto-offset: `docs/rides/SPLIT-INSTRUCTIONS.md`. `src/rides/finance/ride-split.rules.ts` (`buildRideSplitInstruction`, `buildRideSplitIdempotencyKey`, `deterministicRideSplitInstructionId`): validates paid immutable financial snapshot (identities, INR, mode/override match, `paymentStatus=paid`, `commissionBase=fareSubtotal`, `commission<=base`, `riderFareNet=F-C`, fee charge/waiver consistency, `totalCharge=F+P+X+R`, safe-integer overflow, dues/payment reference) fail-closed with local `400 RIDE_SPLIT_INSTRUCTION_INVALID` reason codes; online/company_qr computes `duesOffset=min(D,E)`, `platformShare=C+P+duesOffset`, `riderTransfer=E-duesOffset`, `remainingDues=D-duesOffset` (zero transfer when `D>=E`, remaining dues carry forward; `platformShare+riderTransfer=F+P=T-X-R` with tax/pass-through exposed separately); cash returns `cash_dues` instruction with zero offset/platform share/transfer, `duesAdded=C+P+X+R=T-E`, `remainingDues=D+duesAdded` (matches ADR-0005 `cash_collected` postings); deterministic per-ride/payment/mode `idempotencyKey` (`rsplit_<32hex>`) and instruction id (`rsp_<24hex>`) independent of dues/amount, fitting existing `settlement_transfers` unique `idempotencyKey` index. Non-live only (`status:'instruction_only'`, `executed:false`, disclosure); no route/schema/DTO/OpenAPI/manifest/global-error-code changes (contract stays **57 routes / 50 paths / 66 schemas / 33 error codes**; manifest **17 collections / 74 indexes / 91 ops**). Tests: new `ride-split.rules.spec.ts` (11 tests) with 21-ride (15 online/6 cash -> platform 34300, transfer 120200, cash 61800, rider 182000, dues 0) and 30-ride (12 online/18 cash -> platform 36750, transfer 56850, online pool 93600, cash 140400, rider 197250, dues 0) goldens, boundary/invalid/overflow cases, 250 sealed-random financial invariant scenarios + 50 randomized multi-instruction sequences; rides **71 suites / 415 tests** + tsc/eslint/build green. Real Razorpay Route/transfer execution, provider E2E and finance/legal sign-offs remain OPEN; cash/split settlement stays disabled. Next: Phase 5.3 capture -> transfer on_hold -> release on drop OTP/completion + transfer webhooks.
**P5.1 status (21 Dec 2026): COMPLETE.** Rider linked-account onboarding/KYC + admin status view: `docs/rides/LINKED-ACCOUNTS-AND-KYC.md`. New `rider_linked_accounts` schema/collection (manifest **17 collections / 74 indexes / 91 ops**; unique `(companyId, riderId)`, provider-account lookup, tenant KYC review; raw bank account/IFSC/UPI/account-holder values AES-256-GCM encrypted at rest via `fieldEncryptionPlugin` + explicit service-side `encryptValue`, masked destination/holder persisted; API/audit expose masked values only) and payout provider adapter mirroring UPI QR (`RIDES_PAYOUT_PROVIDER=dev` non-prod deterministic no-op, KYC stays `pending`, `live:false`/`devMode:true` disclosure, never payout-ready; `http` via `RIDES_PAYOUT_BASE_URL` HTTPS-required + `RIDES_PAYOUT_API_KEY` non-placeholder + `RIDES_PAYOUT_TIMEOUT_MS` 1000..60000 default 15000 with injectable fetch, strict response/provider-account/company/rider/method validation and lowercase KYC enum normalization pending/submitted/verified/rejected; prod missing/dev/placeholder/insecure/failure/timeout/invalid response -> `503 RIDE_PAYOUT_PROVIDER_UNAVAILABLE` with zero state change). Pure `ride-linked-account.rules.ts`: bank/UPI validation + masking (`******last4`, `xx***@domain`, holder mask), deterministic SHA-256 destination fingerprint, KYC enum/aliases, linked-account status derivation (`not_onboarded|pending_kyc|active|rejected`), fail-closed `evaluateRideLinkedAccountReadiness` (ready only for existing live non-dev row with KYC `verified` and current live provider; blockers `LINKED_ACCOUNT_MISSING|KYC_NOT_VERIFIED|KYC_REJECTED|PROVIDER_NOT_LIVE|PROVIDER_NOT_CONFIGURED`). `RideLinkedAccountService`: rider `GET/POST /api/v1/rider/rides/linked-account` (POST idempotent 201; tenant scope, optional rider existence 404 `RIDER_NOT_FOUND`, same-fingerprint live KYC-verified replay skips provider call, provider call before encrypted upsert, best-effort audit `rides.linked_account.onboarded` with masked fields only) and admin `GET /api/v1/admin/rides/riders/{riderId}/linked-account` (`RideLinkedAccountAdminController`, `rides.compliance.manage` + `RIDES_ENABLED`, tenant-scoped masked view; missing row returns 200 `not_onboarded` + `payoutReady:false` + `LINKED_ACCOUNT_MISSING`); `getPayoutReadiness`/`assertPayoutReady` fail-closed gate for Phase 5.2+ payout/split operations. Contract/additive routes: **57 routes / 50 paths / 66 schemas** (+ `RIDE_LINKED_ACCOUNT_INVALID` 400 -> 33 error codes; OpenAPI regenerated). Tests: new rules/provider/service/integration specs + DTO/wiring/schema-index/contract updates; rides **70 suites / 404 tests** + tsc/eslint/build green. Real payout-provider sandbox/live onboarding + KYC verification E2E and external Razorpay Route/finance/legal sign-offs remain OPEN; dev adapter never reports live/payout-ready and no cash/split settlement is enabled. Next: Phase 5.2 pure split instruction builder.

**P4.6 status (21 Dec 2026): COMPLETE.** Tests + sandbox integration: `docs/rides/SANDBOX-INTEGRATION-AND-RECONCILIATION.md`. `src/rides/integration/ride-payment-sandbox.spec.ts` wires real `RideFinancialService`, `MobilityLedgerService`, `RidePaymentIntentService`, `RidesPaymentProviderService`, `RidesUpiQrProviderService`, `RidePaymentService`, `RidePaymentWebhookService` and `RidePaymentReconciliationService` with injectable Razorpay Orders/UPI QR `fetch` mocks and unique-indexed in-memory models. Covers Razorpay test-mode order (server-locked 7400 paise, test key, non-live) -> signed raw-body `payment.captured` -> ride completed/paid + financial + ledger (`ride_fare +7100`, `commission -1065`); company QR HTTP mock bound to ride/amount -> `qr_code.credited` -> paid + single voice chime; cash with verified drop OTP -> `ride_fare`/`commission`/`cash_collected` dues; forged/tampered/missing/stale signatures `400 RIDE_WEBHOOK_SIGNATURE_INVALID` and prod missing secret `503 RIDE_PROVIDER_NOT_CONFIGURED` with zero rows/state change; duplicate/replayed webhooks `duplicate:true` zero double credit; out-of-order capture defer -> single credit; amount mismatch dead-lettered as exception without marking paid; worker crash recovery (stale `processing` lock reclaimed after `RIDE_WEBHOOK_LOCK_TIMEOUT_MS`; post-commit throw retried after backoff with idempotent `replayed:true`, one financial/two ledger entries/one paid intent/one chime/one audit); reconciliation drift detection (provider vs locked vs financial vs ledger, reversal excluded, read-only `reconcileRide`/`reconcileAll` + `rides.payment.reconciliation_completed` audit); zone mode gating + cash flag-off; prod provider misconfiguration/outage fail-closed and dev adapters never mark paid. Webhook payload hardening: `sanitizeRideWebhookPayload` deep-redacts card/bank/account/IFSC/VPA/UPI/wallet/email/contact/phone/mobile/Aadhaar/PAN/token/RRN/auth-code/last4/cardholder fields to `[REDACTED]` without mutating input, stores only `rawBodyHash` (never signatures/secrets); normalization keeps internal merchant `paymentId` from notes separate from provider payment id and reads QR entity amounts/currency/status. `RidePaymentWebhookService.claimNext` reclaims stale `processing` rows and result mapping prefers `ride.status` for `rideStatus`. No contract/route/DTO/error-code changes (54 routes / 48 paths / 64 schemas / 32 codes). Tests: new `ride-payment-reconciliation.rules.spec.ts` (8), `ride-payment-sandbox.spec.ts` (8), extended `ride-webhook.rules.spec.ts` (8); rides **66 suites / 382 tests** + tsc/eslint/build green. Real staging E2E with Razorpay test credentials remains OPEN (manual runbook in doc); external sign-offs remain OPEN. Next: Phase 5 split settlement/linked accounts/payouts after sign-off.

**P4.5 status (20 Dec 2026): COMPLETE.** Payment UX guardrails: `docs/rides/PAYMENT-UX-GUARDRAILS.md`. Pure `ride-payment-ux.rules.ts`: guardrails view (`tipPromptPolicy:'disabled'`, no advance tip prompts/post-booking fee prompts/mid-checkout price changes, exact locked fare at start/drop, personal-QR warning), client tip/fee field rejection (400 `RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED` on `tipPaise` etc. with no state change), zone-only payment mode availability (strictly from persisted zone/ride snapshot, never fallback/default-enabled; filtered by real gateway/QR provider selection, `RIDES_CASH_MODE_ENABLED` and production settlement gate -> fail closed with reason codes), retry/change-mode failure guidance from persisted verified-webhook failure snapshots (suppressed once paid/refunded; retry only in `payment_pending` for online/QR; change mode only with another genuinely available mode; locked fare unchanged), deterministic customer ride receipt (`rcpt_<20hex>`) and pure WheelHouse Pass receipt builder (`prcpt_<20hex>`, status limited, never marks paid; Phase 6.1 pass engine will pass verified facts). `RidePaymentStatusDto` additive `guardrails`, `paymentModeAvailability`, optional `failureGuidance`; new `GET /api/v1/portal/rides/{id}/receipt` (`ridesCustomerReceipt`) returns `RideReceiptDto` with locked fare/fare breakdown/payment facts/refund/provider disclosure, ownership + tenant checked. Cancelled-after-pay refunds: `RidesPaymentProviderService.createRefund` reuses the shared provider interface (deterministic dev `dev_rfnd_*` processed with non-live disclosure; Razorpay `POST /payments/{id}/refund` with idempotency key; response validation; prod fail-closed; errors -> 503 `RIDE_PAYMENT_PROVIDER_UNAVAILABLE`); `RideCancelService` optional gateway executes the provider refund after a paid online/QR cancellation is recorded, persists processed/failed snapshots (`provider_refund_processed` / retryable `provider_refund_failed`) without blocking cancellation or double-reversing the ledger, and keeps cash `manual_refund_due`; legacy no-gateway snapshot shape preserved. Route manifest 54 routes / 48 paths / 64 schemas (OpenAPI regenerated; no new error codes). Tests: `ride-payment-ux.rules.spec.ts`, `ride-payment-provider.refund.spec.ts`, extended refund/cancel/payment/DTO/contract/wiring specs; rides **64 suites / 364 tests** + tsc/eslint/build rides green. Docs: `docs/rides/PAYMENT-UX-GUARDRAILS.md` (+ API contract/payment/refund/compliance/Phase 0/RBAC updates). External sign-offs remain OPEN. Next: Phase 4.6 tests + sandbox integration.
**P4.2 status (20 Dec 2026): COMPLETE.** Company dynamic UPI QR provider adapter (`ride-upi-qr.rules.ts` + `ride-upi-qr.provider.ts`): `RIDES_UPI_QR_PROVIDER=dev` (alias noop, non-prod deterministic no-op) / `http` (alias provider/live via `RIDES_UPI_QR_BASE_URL` HTTPS-required + `RIDES_UPI_QR_API_KEY` + `RIDES_UPI_QR_TIMEOUT_MS`), production fail-closed `RIDE_PAYMENT_PROVIDER_UNAVAILABLE`; provider `POST /upi/qr` + `/upi/qr/{id}/expire`; payload binding validated (`am` = locked amount, `tr`/`tn` includes ride id, distinct payload includes both; mismatch/unbound -> no state). `RidePaymentService.createPaymentQr` supports create/replay within TTL, auto-regenerate after expiry, explicit `regenerate`/`expire` actions + `regeneratePaymentQr`/`expirePaymentQr` helpers, provider expiry + `qrHistory`, `rides.payment.qr_created|qr_regenerated|qr_expired` audits, locked amount from company_qr intent or financial preview, client amount rejection; QR stored in `ride.payment.qr` with active/expired/paid status + additive DTO fields. Status polling fallback: `RidePaymentStatusDto` `qrStatus`/`pollIntervalMs` (`RIDE_PAYMENT_POLL_MS` clamp), `getCustomerPaymentStatus`/`getPaymentStatus`/`getRiderPaymentStatus` (`chimePending`) and RideDto `paymentStage`/`qrStatus`/`qr`. Paid company QR updates QR paid + appends one idempotent rider voice-chime event `ride.payment_paid` (`chime/voiceChime/chimeType/sound/event/deviceEvent`) via optimistic version update, including concurrent duplicate confirmation safety. Tests: new `ride-payment-qr.service.spec.ts` 7 tests + DTO validation; rides **59 suites / 323 tests** + tsc/eslint/build green. Docs: `docs/rides/DYNAMIC-QR-AND-PAYMENT-CHIME.md`. Next: Phase 4.3 webhook pipeline.
**P4.1 status (20 Dec 2026): COMPLETE.** `RidePaymentIntent` schema (`ride_payment_intents`, manifest 15 collections / 64 indexes / 79 ops) + `RidePaymentIntentService`: one idempotent intent per `(companyId, rideId, mode)` with deterministic `intentId`/`paymentId`, locked immutable `amountPaise` from the ride financial/fare snapshot, placeholder concurrency claim (one provider call), failure cleanup, and paid mirroring. `RidesPaymentProviderService` + `ride-payment-provider.rules.ts` reuse the shared `PaymentProvider` interface with `RIDES_GATEWAY_PROVIDER` (`dev` non-prod deterministic no-op; `razorpay` shared REST adapter with test/live key validation), production fail-closed `RIDE_PAYMENT_PROVIDER_UNAVAILABLE` mapping, safe idempotency keys/notes/checkout, and no secret/card data. `RidePaymentService.createPaymentOrder`/`selectPaymentMode` now create/replay intents via provider service; client amount fields are rejected 400 (`RIDE_PAYMENT_AMOUNT_NOT_ACCEPTED`/`CLIENT_AMOUNT_NOT_TRUSTED`) and existing locked out-of-band retries never reprice. Prepaid mode (`prepaid:true` / `createPrepaidPaymentOrder`) allowed for active/searching rides (assigned rider -> financial preview; before assignment -> validated immutable fare snapshot), captures via `confirmOnlinePayment` without completing the ride (`rides.payment.prepaid_confirmed`, idempotent replay), then completes once after drop OTP using captured funds (`completedAt` drop time, `paidAt` capture time) with financial/ledger postings once; mismatch/order/currency/intent checks preserved. Tests: new `ride-payment-intent.service.spec.ts` 7 tests + existing P3.3 suite now runs with intent model + DTO/schema/migration locks; rides **58 suites / 316 tests** + tsc/eslint/build green. Docs: `docs/rides/PAYMENT-INTENT-AND-PROVIDER.md`. Next: Phase 4.2 company dynamic QR.
**P3.6 status (20 Dec 2026): COMPLETE.** `RideFinanceSummaryService` + rider endpoints `GET /rider/rides/finance/summary` (materialized balance/dues, today IST earnings/rides/commission from immutable financials, slab progress/next-slab remaining with compliance override, online ratio/policy with state/fallback derivation, env online config, class dues caps, instant payout defaults, commission slabs) and `GET /rider/rides/ledger` (newest-first append-only entries with chronological signed `balanceAfterPaise` pagination via `MobilityLedgerService.listEntriesWithRunningBalance`). Admin `POST /admin/rides/riders/:riderId/ledger-adjustments` (`RideLedgerAdminController`, `rides.compliance.manage` + `RIDES_ENABLED` + idempotency, 201): validates/append-only posts incentive/penalty/signed adjustment via ledger idempotency, returns entry DTO with balance, audits `rides.ledger.admin_adjustment`. `RideLedgerReconciliationService` (`reconcileRider`, `reconcileAll`/`runReconciliation`): compares ledger sums vs materialized payable/dues/signed per rider/all/tenant, reports drift rows/totals, audits `rides.ledger.reconciliation_completed`; read-only CLI job `scripts/rides-reconcile-ledger.js` (`--company`, `--json`, exit 1 on drift). Tests: new finance summary/reconciliation spec 6 tests + wiring; rides **57 suites / 308 tests** + tsc/eslint/build green. Docs: `docs/rides/FINANCE-SUMMARY-AND-RECONCILIATION.md`. Phase 3 complete. Next: Phase 4.1 payment order/intent.
**P3.5 status (20 Dec 2026): COMPLETE.** `ride-cancel.rules.ts` extended: cancellation pickup/no-show fee + verified waiting charge breakdown, cap at locked total charge, refund due, persisted `chargeBreakdown`/`pickupCharge`/`waiting`/`evidence` snapshots, movement waivers (driver not moved 3+ min / moving away) only pre-arrival; `ride-charge-evidence.rules.ts` builds movement evidence from assignment baseline + fresh non-mock server availability (env tolerance/max-age clamps; insufficient evidence never waives) + sanitized pickup-arrival/waiting evidence; `RideAcceptService` captures assignment `startLocation`/`pickupDistanceM`; `RideCancelService` derives evidence, updates payment status + `refund`/`payment` snapshots (`provider_refund_pending` dev disclosure or `manual_refund_due`), reverses existing ride ledger entries idempotently, adds audited `cancelByOps` + `POST /admin/rides/:id/cancel`. Refund/reversal flow: `ride-refund.rules.ts` deterministic snapshots + pro-rata allocation; `RideRefundService` full/partial append-only reversal entries + dispute adjustments; `RideDispute` schema (`ride_disputes` manifest-synced) + `RideDisputeService`/controllers for customer open dispute and admin list/resolve (`reject|refund|adjust|close` mapping locked transitions, refunds mark ride/payment refunded/partially_refunded with reversal entries, adjustments post ledger entries, audits). Tests: cancel rules 3 new + evidence 4 + cancel service 5 + accept baseline 1 + refund rules 2 + refund service 3 + dispute rules 2 + dispute service 5 + wiring/schema sync; rides **56 suites / 301 tests** + tsc/eslint/build green. Docs: `docs/rides/CHARGES-AND-REFUNDS.md`. Next: Phase 3.6 ledger summary APIs + admin ledger adjustment + reconciliation job.
**P3.4 status (20 Dec 2026): COMPLETE.** `rider-compliance.rules.ts`: FULL/ONLINE_ONLY policy normalization/effective override policy, env-configurable rolling online window (`RIDE_ONLINE_POLICY_*`, clamps) + 40% entry/45% recovery hysteresis over newest-first modes (online+company_qr), class dues caps (BIKE/AUTO 10/15k, CABS 25/35k paise) with validated override, slab override helpers (canonical 1500 bps abuse lock), cooldown, shared `evaluateRideCompliancePolicy` blockers (blocked/caps/ONLINE_ONLY cash/cooldown). `RiderComplianceState` extended (rollingPaymentPolicy, recentPaymentModes, policy reason/evaluatedAt, override applied/cleared metadata, cooldown fields, version). `RideComplianceService` + `RideComplianceModule`: recompute after each financial completion (hysteresis preserves rolling result under overrides), admin `GET/PATCH /admin/rides/riders/:riderId/compliance` (`rides.compliance.manage` + `RIDES_ENABLED` + idempotency) with audited slab/abuse override (15% + ONLINE_ONLY), explicit override, clearOverrides, cooldown set/clear, validation + `rides.compliance.updated`/`online_policy_recalculated` audits. Integration: `RideFinancialService` locks completion rate to compliance slab override (`slabOverrideApplied`/`slabOverrideRateBps`, preview too) and recomputes compliance after financial create; dispatch offer eligibility passes overrides/cooldown and offer preview applies override; `RideAcceptService` re-evaluates shared compliance gate inside accept transaction (422 `RIDE_RIDER_NOT_ELIGIBLE`, zero side effects); payment cash eligibility uses override-aware policy. Tests: rules 5 + service 6 + gates 4 + dispatch integration 1; rides **50 suites / 274 tests** + tsc/eslint/build green. Docs: `docs/rides/RIDER-COMPLIANCE.md`. Next: Phase 3.5 cancellation/pickup/waiting charges + refunds/reversals.
**P3.3 status (20 Dec 2026): COMPLETE.** `ride-payment.rules.ts`: mode allow-list from zone/ride snapshot, cash flag + ONLINE_ONLY/override + vehicle-class dues cap eligibility (commission + fee charge + tax + pass-through), dev payment-order/dynamic-UPI-QR builders with TTL clamps + dev disclosures, production settlement-mode gates (disabled/missing refs/cash pilot ref) and provider fail-closed guards. `RidePaymentService`: rider `POST /rider/rides/:id/payment-mode` (online/company_qr pending state + deterministic dev order; cash blocks or completes with immutable financial + ledger postings -> dues commission+fee[+tax+pass-through], assignment release/availability free; `confirmedCashReceived:false` pending cash), `POST /rider/rides/:id/payment-qr` (company dynamic QR bound to ride/amount/TTL), customer `POST /portal/rides/:id/payment/order` (server-side amount) + `GET /portal/rides/:id/payment`, `confirmOnlinePayment` webhook hook (amount/currency/order validation, completes once, idempotent duplicate/concurrent and before/after mode selection), audits. `RideFinancialService.completeRideAndRecordFinancial` accepts completion patch + `findFinancialByRideId`; `buildRideTransitionSet` persists payment fields; `RideFinanceModule`/`RideLifecycleModule` + controllers wired with idempotency. Tests: rules 5 + service 9 (incl. 10 concurrent confirms, webhook-first ordering, cash dues tax/toll, hard cap/ONLINE_ONLY, prod fail-closed); rides 47 suites / 257 tests + tsc/eslint/build green. Docs: `docs/rides/PAYMENT-MODE-SELECTION.md`. Next: Phase 3.4 rider compliance state.
**P3.2 status (20 Dec 2026): COMPLETE.** Append-only `MobilityLedgerEntry` (`mobility_ledger_entries`, manifest-synced unique `entryId` + unique `(riderId,referenceType,referenceId,type)` idempotency, immutability hooks) + materialized balances on `RiderComplianceState` (`payablePaise`/`duesPaise`/`signedBalancePaise`); pure rules for locked+alias/memo entry types, signed integer paise validation, auto-offset delta math, summaries, completion postings (online/QR ride_fare+commission; cash + cash_collected); `MobilityLedgerService` with idempotent `postEntry` (optimistic balance version retries, duplicate rollback/transaction abort, audit), `postRideCompletionEntries`, `reverseEntry` (opposite reversal entries, idempotent double-reverse prevention, ownership), `getBalance`, `findEntryByReference`, `listEntries`, `listRideEntries`, `reconcileRiderBalance`; `RideFinanceModule` wiring. Tests: rules + service specs incl. auto-offset, cash dues, 20 concurrent postings, 10 duplicate-entry storm, reversal-only; finance+sync 5 suites / 33 tests green, full rides 45 suites / 243 tests + tsc/eslint/build green. Docs: `docs/rides/MOBILITY-LEDGER.md`. Next: Phase 3.3 payment mode selection/completion wiring.
**P3.1 status (20 Dec 2026): COMPLETE.** Immutable `RideFinancial` (`ride_financials`) + `RideDailyCounter` (`ride_daily_counters`) schemas manifest-synced with immutability hooks; pure `buildRideFinancialSnapshot` (commission base from locked components, customer charge validation, half-up commission, marginal slabs 15/12/10%, IST day key, payment mode/status validation); `RideFinancialService` with idempotent `recordRideCompletion` (existing-ride replay, atomic counter upsert `$inc` with retry, concurrent duplicate rollback/transaction abort, `rides.financial.created` audit), `completeRideAndRecordFinancial` (locked `payment_pending -> completed` transition + assignment completed/released + availability freed + financial/counter in one transaction/session, idempotent replay, audit) and reads `getFinancialByRideId`/`getDailyCounter`; `RideFinanceModule` registered. Tests: rules + service specs incl. 25-ride slab sequence, cross-day reset, 15 concurrent completions unique slabs, 10 concurrent duplicate same-ride completions, completion flow; rides 43 suites / 231 tests green, tsc/eslint/build green. Docs: `docs/rides/FINANCIAL-CORE.md`. Next: Phase 3.2 mobility ledger.
**P2.6 status (20 Dec 2026): COMPLETE.** Admin live rides read model in `RideOpsService`/`RideAdminOpsController`: `GET /admin/rides/live` (`RideLiveOpsSnapshotDto`: active statuses, per-status counts + waiting/openOffers/staleGps, active ride projections with safe points/dispatch/live verified waiting timers, stale GPS rider ids `RIDE_STALE_LOCATION_SECONDS`, read-only, tenant-scoped) and `GET /admin/rides/:id` (`RideDetailDto`: ride, immutable financial snapshot, offers + assignments history without raw lease token, timeline/events, ledgerEntries placeholder, 404/cross-tenant safe); existing reassign route kept. Frontend skeleton: `rider-rides.api.ts` + `rider-rides-view.ts` (status/action gates, paise formatting, dev geo env `VITE_RIDES_DEV_*`, coordinate-only mocked map preview) + `RiderRideModePage` route `/rider/ride`; admin `rides-ops.api.ts` + `RidesLiveOpsPage` route `/admin/rides/ops` with nav/permission `rides.ops.manage`, live board, detail panel, reassign form; dev-provider/staging runbook documented. Tests: backend 41 suites / 218 tests, frontend new 8 vitest tests, tsc/eslint/build green. Docs: `docs/rides/APP-SKELETON-AND-ADMIN-OPS.md`.
**P2.5 status (20 Dec 2026): COMPLETE.** Trip flow: hashed-only pickup/drop OTPs generated at ride creation (`ride-otp.rules`: dev fixture/prod CSPRNG + secret fail-closed, TTL/attempt clamps, create response returns transient `pickupOtp`); `RideTripService` + rider endpoints for geofenced arrival <=100m (`arrived-pickup`/`arrived-drop`: ownership+lease checks, GPS accuracy/age/spoof, optional server-location cross-check, explicit ARRIVAL_* error codes, evidence persisted), pickup OTP start (`pickup-verify`: attempt/expiry caps, verified-arrival requirement, waiting charge frozen, `in_progress`), drop OTP end (`drop-verify`: verified drop arrival, `payment_pending`, trip ended); pure waiting timer (`evaluateRideWaitingCharge`: grace + commenced-minute per-minute with `RIDE_WAITING_NOT_VERIFIED` guard); share links + public tracking (`ride-tracking.*`: HMAC token hash-only, TTL/secret env, safe read model, event poll/resume after lastSeq, SSE stream with realtime:ready/replay/heartbeat); customer `POST /portal/rides/:id/share-link`, public `GET /public/rides/track/:token[/events|/stream]`. Tests: 4 new trip spec files + wiring coverage; rides 41 suites / 216 tests green, tsc/eslint/build green. Docs: `docs/rides/TRIP-FLOW.md`. Next: Phase 2.6 app skeleton + admin live rides read model.
**P2.4 status (20 Dec 2026): COMPLETE.** Configurable lifecycle policy (`RIDE_STALL_REMATCH_*`, `RIDE_REWAVE_ON_*`, `RIDE_REMATCH_ON_DRIVER_CANCEL`, ticker env; pure `evaluateRideDriverStall`). `RideDispatchService`: `expireDueOffers` (marks lapsed offers expired + audits + re-waves), `tick` (expiry/re-wave, searching ride wave advancement/exhaustion, stalled pre-pickup scan + silent re-match), `silentRematch` (two-step locked transitions, old assignment `reassigned`, lease revoked, old driver availability freed, open offers cancelled, fare/payment locked unchanged, excludes stalled driver, capped retries, re-waves), `reopenForRematch` (cancelled_by_driver/no_driver_found -> searching + re-wave); in-process `RideLifecycleTickerService` (`unref`, single-flight, error safe). Re-wave hooks: `RideRiderService.declineOffer` advances dispatch when `RIDE_REWAVE_ON_DECLINE`; `RideCancelService.cancelByRider` reopens/re-waves when `RIDE_REMATCH_ON_DRIVER_CANCEL`. Ops manual reassign `RideOpsService` + `RideAdminOpsController` (`POST /admin/rides/:id/reassign`, `rides.ops.manage`, idempotent): direct target assignment with fresh lease + old lease revoke/old driver release/target BUSY/offers cancelled/audit, or queue reassign back to `searching_driver` with dispatch reset; pre-pickup statuses only; compensation on standalone failures; fare locked. Tests: 4 new spec files (policy/stall matrix, expiry/tick/silent/reopen, cancel+decline re-wave hooks, ops reassign validation matrix + wiring/ticker). Rides 37 suites / 199 tests green; tsc/eslint/build green. Docs: `docs/rides/OFFER-LIFECYCLE.md`. Next: Phase 2.5 trip flow.
**P2.3 status (20 Dec 2026): COMPLETE.** Customer portal create/list/detail/cancel (`RideCustomerController` + `RideCustomerBearerGuard`), rider offers list/atomic accept/decline/active/cancel (`RideRiderController` reusing rider bearer guard); `RideCreateService` verifies+consumes single-use quote, revalidates zone/class/payment-mode/pass/cash flags, persists immutable snapshots + `ride.created` event/audit, starts dispatch; `RideCancelService` + pure v1 rules (free window, GPS no-move/moving-away waivers, capped fee, full paid refund on driver cancel) releasing assignment lease/offers/availability; `RideDispatchService` uses shared H3 candidate filter + wave policy (`RIDE_DISPATCH_*` env) + Phase 2.1 eligibility gate (docs, permits, compliance ONLINE_ONLY/dues, wave radius) and issues `ride_offers` with upfront snapshots/net earnings/slab preview and deterministic scoring; `RideAcceptService` implements three-layer atomic accept (shared Redis/memory rider lock `lock:rider:{riderId}`, conditional offer/availability/ride version updates, unique partial ride/rider/vehicle active indexes + lease `lease_<48hex>`), idempotent replay, sibling offer cancel, outbox/audit and clean 409s (`RIDE_OFFER_EXPIRED`, `RIDE_OFFER_ALREADY_TAKEN`, `RIDE_RIDER_ALREADY_ON_ACTIVE_RIDE`, `RIDE_VEHICLE_ALREADY_ASSIGNED`). Added `rider_compliance_states` schema (manifest-synced). Tests: 10 new spec files incl. concurrent same-ride/one-driver race tests; rides 33 suites / 181 tests green, tsc/eslint/build green. Docs: `docs/rides/CREATE-DISPATCH-ACCEPT.md`. Next: Phase 2.4 offer lifecycle/rewave/re-match/admin reassign.
**P2.2 status (20 Dec 2026): COMPLETE.** Ride domain schemas added and index-sync tested against the locked manifest: `Ride` (`rides`), `RideOffer` (`ride_offers`), `RideAssignment` (`ride_assignments`, `vehicleId` required, pre-validate `isActive` hook + 3 unique partial active indexes). Pure state machine `src/rides/rides/ride-state.ts`: per-edge `RideTransitionRule` derived from locked `RIDE_TRANSITIONS`, `planRideTransition` (OTP guards for `arrived_pickup -> in_progress` / `arrived_drop -> payment_pending`, required reason for cancel/no-show/dispute/refund, optimistic version, assignment snapshot sync/release, offer-cancel effect, timestamp fields, monotonic `ride.state_changed` realtime events + `rides.ride.transition` audit events, 409 `RIDE_INVALID_TRANSITION`), `buildRideCreationArtifacts` (`ride.created` seq 1 + audit). Offer state (`ride-offer-state.ts`: statuses/transitions/conflict codes/decline reasons/event+audit names) and assignment state helpers (`ride-assignment-state.ts`). Tests: `ride-state.spec.ts` (exhaustive 16x16 transition matrix + happy path + guards + schemas), `ride-offer-state.spec.ts`, schema index sync. Docs: `docs/rides/RIDE-DOMAIN.md`. Next: Phase 2.3 create API + wave dispatch offers + atomic accept.
**P2.1 status (20 Dec 2026): COMPLETE.** Shared dispatch primitives extracted to `src/mobility/dispatch/**` (eligibility contract, weighted scoring, wave policy + offer expiry, H3 candidate filter, Redis/memory accept lock, assignment lease) and delivery refactored to delegate: `resolveWaveDispatchPolicy` + helpers -> generic wave policy, `RiderLockService` thin adapter -> generic `AcceptLockService` (delivery API/key/env/behavior preserved), `scoreRiderMatch` -> generic `computeWeightedScore`, `buildCandidateBucketFilter` -> generic `buildH3CandidateFilter`, `resolveAssignmentLeaseTtlSeconds` -> generic lease resolver. Delivery + mobility regression: `mobility-dispatch.regression.spec.ts` proves parity; combined rides+mobility+delivery 84 suites / 752 tests green. Pure local-rides eligibility rules `evaluateRideRiderEligibility` + `rideEligibilityGate` (`src/rides/dispatch/ride-eligibility.ts`): profile/KYC, docs, commission vs plan mode, vehicle class/seats/AC, zone permit flags (fail closed), availability/heartbeat/location accuracy/stale/spoof, active ride limit, zone/class enabled, compliance (ONLINE_ONLY cash block, dues soft warning/hard cap by class), wave limits; 7 tests. Docs: `docs/rides/DISPATCH-PRIMITIVES.md`. Next: Phase 2.2 ride domain schema + state machine.

Still open from Phase 0: external finance/CA/legal/Route sign-offs (tracked in the compliance doc). Collection/index manifest is locked (P0.4) and schemas added in Phases 1+ must match it.

Chunks:

- P0.1 Clean working tree: review/commit existing uncommitted changes on a branch; capture baseline test results.
- P0.2 [COMPLETE 20 Dec 2026] Write ADRs for: local ride scope, paise money convention, commission base definition, state machine, payment/settlement flow, Razorpay Route dependency, feature flags -> `docs/rides/adr/ADR-0001` .. `ADR-0007` + README; drift-checked by `src/rides/contracts/ride-adr.spec.ts`.
- P0.3 [COMPLETE 20 Dec 2026] Define API contract (OpenAPI): route manifest + generated OpenAPI + class-validator DTO classes/registry + error catalogue (`docs/rides/ERROR-CATALOGUE.md`) + validation spec.
- P0.4 [COMPLETE 20 Dec 2026] Collection/index manifest entries for `rides`, `ridezones`, `ride_ratecards`, `ride_financials`, `mobility_ledger_entries`, `rider_compliance_states`, `customer_passes`, `settlement_transfers` (+ quotes/offers/assignments/daily counters/disputes/idempotency) with index names, TTLs, runner and lint spec -> `docs/rides/DATA-MIGRATION-PLAN.md`, `src/rides/schemas/rides-index-manifest.ts` (14 collections / 59 indexes / 73 ops), `scripts/rides-migrations.js`.
- P0.5 [COMPLETE 20 Dec 2026] Feature flag + role/permission checks: `RidesFeatureGuard`/`@RequireRideFlag` env resolver (default off), rider bearer guard reuse alias, 6 `rides.*` permissions registered in `ALL_PERMISSIONS` + route mapping + default role seeds; `docs/rides/RBAC-AND-FLAGS.md`, tests in `src/rides/security/`.

Checks / exit gate:

- Clean branch, CI green baseline recorded.
- ADRs + API contract reviewed; no open ambiguity on commission base, money units, or payment flow.
- Feature flag off: existing test suites unchanged and green.

### Phase 1 - Zone capability config + ride fare engine + quote (approx 1.5-2 weeks)

Chunks:

- P1.1 [COMPLETE 20 Dec 2026] `RideZone` schema + admin CRUD + pincode serviceability: tier, pincodes/polygon, enabled vehicle classes, payment methods, maxRoadKm, cancellation policy, commission rule ref, service hours, permit flags, fallbackDistanceAllowed, support coverage window, supply readiness thresholds, feature flag -> `src/rides/zones/**`, `src/rides/idempotency/**`, `docs/rides/ZONES-AND-SERVICEABILITY.md`.
- P1.2 [COMPLETE 20 Dec 2026] Rate cards per (zone/tier, class), versioned, admin CRUD with validation; seed templates for Tier 1/2/3 (bike/auto/hatchback/sedan/SUV) -> `src/rides/ratecards/**`, `scripts/seed-ride-ratecards.js`, `docs/rides/RATE-CARDS.md`.
- P1.3 [COMPLETE 20 Dec 2026] Pure fare engine + unit/property tests: `src/rides/pricing/ride-fare.rules.ts` + spec; all components, min fare, night multiplier, waiting, dead-mile pickup, tax, platform fee, pass waiver hook, paise rounding, no negative results; docs/rides/FARE-ENGINE.md.
- P1.4 [COMPLETE 20 Dec 2026] Quote service + token: `src/rides/quotes/**` (`calculateRideFare` + zone/route/card resolution + HMAC token + `ride_quotes` snapshot + verify/consume/getSnapshot); docs/rides/QUOTES.md; new error code RIDE_RATE_CARD_NOT_CONFIGURED.
- P1.5 [COMPLETE 20 Dec 2026] Route/zone resolver: `resolveRideZoneForLocations` + `resolveZoneByPincode`; routing-backed serviceability (`RideServiceabilityService` via `DeliveryDistanceService`) with road vs approximate labels, fail-closed `ROUTING_UNAVAILABLE`, `maxRoadKm` cap, explicit `PICKUP_OUTSIDE_ZONE`/`DROP_OUTSIDE_ZONE`/`DIFFERENT_ZONES`/`VEHICLE_CLASS_NOT_ENABLED`/`MAX_ROAD_KM_EXCEEDED` reason codes; docs/rides/ROUTING-AND-SERVICEABILITY.md. Phase 1 complete.

Checks / exit gate:

- Table-driven + property tests for fare math; token tamper, expiry, replay, cross-user reuse rejected.
- Rate card version change does not mutate in-flight quotes.
- No routing provider in prod without configuration -> clean 503/fail-closed; approximate label only when zone allows.
- API + admin UI (basic config) E2E happy path; quality gate green.

### Phase 2 - Ride domain, atomic dispatch, trip lifecycle (approx 2.5-3 weeks)

Chunks:

- P2.1 [COMPLETE 20 Dec 2026] Extract/generalize dispatch primitives (eligibility interface, candidate search, scoring, wave policy, offer TTL, lock, lease) into `src/mobility/dispatch/**`; delivery delegates with regression parity (`mobility-dispatch.regression.spec.ts`); ride eligibility rules (`src/rides/dispatch/ride-eligibility.ts`) for classes, seats/AC, permits, plan/commission mode, compliance state, docs, location, wave. Docs: docs/rides/DISPATCH-PRIMITIVES.md.
- P2.2 [COMPLETE 20 Dec 2026] Ride domain schema + state machine: `searching_driver -> driver_assigned -> en_route_pickup -> arrived_pickup -> in_progress (pickup OTP) -> arrived_drop -> payment_pending (drop OTP) -> completed -> closed` plus `cancelled_*`, `no_show`, `expired`, `disputed`, `refunded`; schemas `rides`/`ride_offers`/`ride_assignments`; pure transition table + realtime/audit events. Docs: docs/rides/RIDE-DOMAIN.md.
- P2.3 [COMPLETE 20 Dec 2026] Create ride API (idempotent, revalidates quote token, creates ride + search), cancel rules v1, wave dispatch offers to eligible drivers, atomic accept with three-layer lock (Redis + conditional DB update + unique partial indexes) for ride/driver/vehicle; clean 409 responses. Docs: docs/rides/CREATE-DISPATCH-ACCEPT.md.
- P2.4 [COMPLETE 20 Dec 2026] Offer lifecycle: expiry timers, decline reasons, re-wave, silent re-match policy if accepted driver stalls (configurable, keeps locked fare), ops manual reassign with lease revoke. Docs: docs/rides/OFFER-LIFECYCLE.md.
- P2.5 [COMPLETE 20 Dec 2026] Trip flow: geofenced arrival <=100m, pickup/drop OTP, start/end ride, waiting timer (grace + per-minute with evidence), route/pin share token, realtime ride channel events + tracking endpoint. Docs: docs/rides/TRIP-FLOW.md.
- P2.6 [COMPLETE 20 Dec 2026] Driver/rider app skeleton integration in staging with mocked map or dev providers; admin live rides read model (list/detail/reassign). Docs: docs/rides/APP-SKELETON-AND-ADMIN-OPS.md.

Checks / exit gate:

- Race suite: 100 concurrent accepts on same offer -> exactly 1 success; 100 concurrent accepts by one driver across rides -> exactly 1; concurrent create/accept/cancel transitions consistent.
- State machine exhaustive test: no illegal transition possible; every transition emits event + audit.
- Fake-clock tests for offers, arrival geofence, waiting grace, stale GPS rejection.
- E2E staging: customer requests -> driver accepts -> arrive -> pickup OTP -> in progress -> drop OTP -> completed; cancel before/after accept; driver cancel -> re-match.
- Load check at >=10x pilot peak for request/accept path on staging; p95 accept latency target met.
- Flag-off test: delivery flows unaffected.

### Phase 3 - Financial core: commission slabs, fee, ledger, caps, 40% rule (approx 2-3 weeks)

Chunks:

- P3.1 [COMPLETE 20 Dec 2026] `ride_financial` immutable record created atomically at completion from ride snapshot; paise amounts; commission base computation; slab assignment via atomic per-driver-per-IST-day counter; rate locked. Docs: docs/rides/FINANCIAL-CORE.md.
- P3.2 [COMPLETE 20 Dec 2026] Append-only mobility ledger service: entry types (locked + `platform_fee`, `cash_dues`, `settlement`, `pass_fee_waiver` memo), unique idempotency index, materialized rider balances (`payablePaise`, `duesPaise`, `signedBalancePaise` on compliance state), automatic dues/payable offset, reversal-only corrections, completion postings + reconciliation. Docs: docs/rides/MOBILITY-LEDGER.md.
- P3.3 [COMPLETE 20 Dec 2026] End-ride payment mode selection API: online / company QR / cash; cash completion records dues = commission + platform fee (+ tax/pass-through) through financial + append-only ledger; online/QR pending state with dev pending order + company dynamic QR; customer order/status; webhook confirmation hook idempotent regardless of ordering (amount/currency/order validation, duplicate/concurrent replay, single financial/counter/ledger); production settlement/provider fail-closed gates. Docs: docs/rides/PAYMENT-MODE-SELECTION.md.
- P3.4 [COMPLETE 20 Dec 2026] Rider compliance state: rolling online ratio (window config + 45% hysteresis, FULL/ONLINE_ONLY labels), soft/hard negative caps by class, slab/abuse override to 15% + ONLINE_ONLY, cooldown, audited admin compliance GET/PATCH, integrated into dispatch eligibility at offer and accept time and locked into completion commission. Docs: docs/rides/RIDER-COMPLIANCE.md.
- P3.5 [COMPLETE 20 Dec 2026] Cancellation/pickup/waiting charge rules with persisted evidence snapshots (movement baseline at accept, availability movement, verified pickup arrival + waiting charge, pickup/no-show fee, caps, no customer fee when driver not moved 3+ min or moving away); ops admin cancel endpoint; refund/reversal snapshot + idempotent append-only ledger reversals (full/pro-rata partial) and dispute open/list/resolve (`reject|refund|adjust|close`) with dev provider disclosure. Docs: docs/rides/CHARGES-AND-REFUNDS.md.
- P3.6 [COMPLETE 20 Dec 2026] Ledger summary APIs for rider app (balance, dues, today earnings/commission, slab progress, online ratio/policy, caps, slabs) + ledger feed with running balance + admin ledger adjustment endpoint with audit (`rides.compliance.manage`) + reconciliation service/CLI job comparing ledger sum vs materialized balances. Docs: docs/rides/FINANCE-SUMMARY-AND-RECONCILIATION.md.

Checks / exit gate:

- Property tests: ledger invariant (sum entries = balances) across random event sequences incl. duplicates/out-of-order deliveries; idempotent replay creates no extra entries.
- Concurrency test: parallel completions for same driver assign unique slab numbers; count 1..10->15%, 11..20->12%, 21+->10%; IST midnight rollover test.
- Worked example test: 21 rides at Rs 100 across modes reproduces exact spec numbers (Rs 343 platform, Rs 1,757 net for 15 online/6 cash etc.) in paise.
- 40% rule threshold tests + hysteresis; negative caps soft/hard tests; cash blocked if it would cross hard cap; ONLNE_ONLY blocks cash offers, allows online.
- Reconciliation job drift = 0 on seeded dataset; admin adjustment audited.
- E2E: complete ride cash -> dues; complete online ride -> payable/offset; ledger screens.
- Flag-off regression: delivery ledger untouched.

### Phase 4 - Payment gateway modes + dynamic QR + webhook pipeline (approx 2.5-3 weeks)

Chunks:

- P4.1 [COMPLETE 20 Dec 2026] Payment order/intent per ride at end (or prepaid mode), reusing provider interface; amount locked from ride financial snapshot; no client-supplied amount trust. Docs: docs/rides/PAYMENT-INTENT-AND-PROVIDER.md.
- P4.2 [COMPLETE 20 Dec 2026] Company dynamic QR: per-ride UPI QR provider adapter (dev no-op / HTTPS HTTP provider / prod fail-closed), TTL 60..3600s, payload bound to ride id + locked amount, regenerate/expire with provider expiry + history, status polling fallback (`qrStatus`/`pollIntervalMs`/rider status), and idempotent rider voice-chime event on paid (`ride.payment_paid`). Docs: docs/rides/DYNAMIC-QR-AND-PAYMENT-CHIME.md.
- P4.3 [COMPLETE 20 Dec 2026] Webhook pipeline: raw body verification (HMAC), event dedupe store, fast 202 ack + queue, idempotent processor for payment captured/failed/refunded, amount/order/ride validation, out-of-order safe, ledger + ride payment state update, DLQ and replay tool. Docs: docs/rides/PAYMENT-WEBHOOKS.md.
- P4.4 [COMPLETE 20 Dec 2026] Cash collection flow: driver confirms cash received (with drop OTP already verified), customer fare display shows exact locked amount, warning against personal QR; dues recorded immediately. Docs: docs/rides/CASH-COLLECTION.md.
- P4.5 [COMPLETE 20 Dec 2026] Payment UX guardrails: exact fare display at drop, no advance tip prompts, payment mode availability from zone config, refunds for cancelled-after-pay, failure handling (retry/change mode), customer/pass receipts. Docs: docs/rides/PAYMENT-UX-GUARDRAILS.md.
- P4.6 [COMPLETE 21 Dec 2026] Tests + sandbox integration: Razorpay test-mode order -> pay -> webhook -> ride paid; QR provider mock; webhook signature invalid/duplicate/forged; worker crash mid-processing -> retry exactly once; reconciling provider payment vs ledger. Docs: docs/rides/SANDBOX-INTEGRATION-AND-RECONCILIATION.md. Real staging E2E with live test credentials remains OPEN (manual runbook in doc).

Checks / exit gate:

- E2E staging all three modes: in-app online, company QR, cash; amounts match to the paise.
- Duplicate/replayed/out-of-order webhooks produce zero double credits; invalid signature rejected 400; amount mismatch flags exception, does not mark paid.
- Provider unavailable in prod -> clear error, no state change; dev adapter never marks paid.
- No sensitive card/bank data logged; secrets not in repo; PII masked in logs.
- Payment mode gating by zone verified; flag-off safe.

### Phase 5 - Split settlement, linked accounts, dues auto-offset, payouts (approx 3 weeks)

Chunks:

- P5.1 Rider linked account onboarding via provider (bank/UPI, KYC status), admin status view, fail-closed when missing; sensitive data masked/encrypted.
- P5.2 Split instruction builder (pure, tested): given ride financial + rider dues + payment mode: platform share = commission + fee + min(dues, riderShare), rider transfer = riderShare - offset, remaining dues update; idempotency key per ride/payment.
- P5.3 Payment capture -> transfer on_hold -> release on drop OTP/completion (or immediate where completion already verified); transfer webhooks processed idempotently; failure retry/DLQ; refund/reversal handling; never retry a transfer blindly without status check.
- P5.4 Settlement modes: default gateway cycle (T+1/T+2 per account terms, free); optional same-day/instant with fee; 1 free instant/day policy (threshold Rs 300, clean dues, >=40% online) configurable; fee ledger entry; rider payout UX data.
- P5.5 Settlement reconciliation: daily provider settlement report vs ride financials vs ledger vs bank credits; variance report, exception queue, CSV export; admin ops page.
- P5.6 Compliance-gated launch mode: config to disable cash/personal QR and/or gate settlement features per zone until Route/PA approval + finance sign-off; manual batch payout path (existing adapter) available only with explicit legal/finance approval.

Checks / exit gate:

- Simulated provider tests: capture+hold+release happy path; dues > rider share; partial offset; refund after transfer; transfer failed/reversed; webhook duplicates/order; provider timeout/retry idempotency.
- Invariant test: for any sequence, platform revenue = commission + platform fee - refunds; rider net = fares - commission regardless of payment mix; total gateway flows reconcile with ledger.
- Reconciliation test dataset zero unexplained variance; CSV totals match.
- Security: linked account data encrypted/masked; RBAC on settlement admin endpoints; audit trail.
- Finance/CA sign-off recorded for commission/GST/fee treatment and Route eligibility; if not signed, flags remain off and cash mode disabled.
- Load test settlement worker at 10x projected peak; p95 webhook processing lag target.

### Phase 6 - Customer pass, cancellation/pickup/waiting polish, safety (approx 1.5-2 weeks)

Chunks:

- P6.1 Pass product (Rs 99/month): plan config, purchase/renew via gateway, period + status, cancellation auto-renew policy, receipts; entitlement service with usage counters per IST calendar month.
- P6.2 Entitlement enforcement: platform fee waiver <=40 rides/month, 2 zero-penalty cancellations, rental coupon >Rs 1,500, delivery insurance <=Rs 2,000 hook, surge cap hook (inactive until surge exists); boundary tests 40th/41st ride, expiry mid-ride, refund/chargeback on pass payment.
- P6.3 Cancellation policy engine finalization by zone (free windows, driver-not-moved/wrong-way GPS evidence), customer fee matrix, driver penalty policy (post-accept cancel, no-show) with appeal.
- P6.4 Waiting meter + dead-mile pickup compensation with geofence/GPS evidence and transparent line items; dispute evidence snapshots.
- P6.5 Safety: share live trip link (no app), masked call/chat (reuse messaging), one-tap SOS with location snapshot to ops, ratings/review after ride, preferences profile minimal (optional quiet/AC/extra luggage tags stored for later), smooth-driver signal ingestion point (no enforcement yet).

Checks / exit gate:

- Entitlement property tests + boundary/rollover/expiry cases; pass payment webhook idempotent.
- Cancellation evidence tests: no fee without movement evidence; fees computed once; reversals on ops override.
- Waiting/pickup comp calculations property-tested; geofence spoof rejection.
- E2E pass purchase -> ride fee waived (up to 40) -> 41st charged; cancellation waiver consumed.
- Security review on SOS/share link token scope + expiry; privacy masking checks.

### Phase 7 - Rider app (rides mode) + customer ride UI + ops console (approx 3 weeks)

Chunks:

- P7.1 Customer web/PWA ride flow: pickup/drop search with pincode/geo suggestions, category cards with all-in upfront estimate, confirm, searching/waves state, cancel with reason, live map/tracking, OTP display, payment choice/pay, rating, receipts. Explicit honesty labels for approximate ETA, no fake driver data.
- P7.2 Rider app rides mode: online/offline + ride offers full-screen with countdown, upfront pickup km, drop area, road km, payment mode, net earnings preview; accept/decline; navigation handoff; geofence arrival; OTP entry; waiting timer; end ride; payment mode selector (online/QR/cash) with dues/cap/online-ratio warnings; QR screen with voice chime; dues repayment link; earnings page with today slabs progress + 40% indicator + balance/dues; break/pause toggle (no streak loss semantics v1).
- P7.3 Admin/ops console: live rides map/list (status, SLA, stale GPS), manual reassign/cancel with audit reason, fare/ledger detail with entries, dues and cap override, settlement exceptions dashboard, zone/rate-card/pass config screens.
- P7.4 Offline resilience: queue OTP/status actions with idempotency keys; reconnect/resume for WS; push notification deep links.
- P7.5 Accessibility/responsive + copy review; Playwright specs with mocked geolocation/clock/network for both apps.

Checks / exit gate:

- Playwright E2E (mocked time/GPS/payment provider) for full customer and rider journeys, cancellation, payment modes, pass; mobile viewport coverage.
- Rider sees exact net earnings preview matching backend calculation for same inputs (contract test shared pure function or golden fixtures).
- No dark patterns: no pre-checked tips, no post-booking fee prompts, fare shown locked at start and end; copy verified.
- Offline/reconnect E2E: actions queued and replayed idempotently.
- Lighthouse/a11y budget for new pages; error states (no driver found, payment failed, expired quote) tested.

### Phase 8 - Hardening, scale readiness, pilot launch (approx 3-4 weeks)

Chunks:

- P8.1 Redis GEO/H3 presence hot path + cached eligibility projection; remove per-ping DB writes; sampled persistence.
- P8.2 Queue/stream backbone: outbox -> stream/queue partitioned by zone/city; delayed scheduler for offers/waiting/expiry; DLQ tooling; worker deployments separated from API.
- P8.3 Realtime scale: WS gateway pods with Redis cluster pub/sub channels per ride/zone, sequence/resume, SSE/poll fallback; connection load test.
- P8.4 Payments/settlement worker scale + provider circuit breakers, retry budgets, idempotency store durability; daily recon automation + alerting.
- P8.5 Load/soak/chaos: parallel dispatch race at 100x, 24h soak at target peak, Redis/Mongo/worker/provider fault injection, backup/restore rehearsal, RTO/RPO check.
- P8.6 Observability/SLO dashboards/alerts: dispatch funnel, match rate, accept rate, cancel rate, stale GPS, payment success, webhook lag, settlement variance, ledger drift, audit chain; runbooks + on-call.
- P8.7 Security/legal gate: pen test, DPDP/PII review, consent/terms, insurance/declared value, state AVS/aggregator guidelines check, DPIA for location storage, secrets management, rate limiting/abuse tests.
- P8.8 Pilot launch: seed supply in one anchor zone (Wave 1), enable zone flag with limited classes/payment modes, supply readiness threshold check (minimum verified riders/vehicles per pincode, support window), UAT script sign-off, staged ramp to next zones/tiers using config only.

Checks / exit gate:

- Load tests meet targets at >=10x pilot peak and projection validated for 1M rides/day trajectory; documented capacity plan with headroom.
- Chaos results: no double-booking, no lost payment webhook, no ledger drift, system self-recovers within SLO; no phantom/fabricated GPS or ETA.
- Restore drill evidence; dashboards/alerts live; runbook published.
- Launch gate checklist signed: finance/CA, legal, security/pen test, ops on-call, support coverage, rollback flag tested.
- Pilot KPIs tracked: active verified supply per pincode, search-to-booking conversion, cancel/no-show rates, on-time pickup/completion, stale-GPS rate, payout reconciliation, support SLA, zero double-booking, zero fabricated data incidents.
- Scaling to next zones requires zero code changes: only zone/rate-card/payment config + supply readiness.

---

## 7. "Always-on" verification matrix (every PR / every phase)

- Typecheck + lint + build (existing quality gate).
- Unit tests for all pure rules (fare, slabs, caps, 40% rule, split math, state machine, quote token).
- Property-based tests for money/ledger (invariants, rounding, idempotency).
- Integration tests with in-memory Mongo/Redis where available; contract tests for provider adapters (no real external call).
- Race/concurrency tests for dispatch/accept and payment webhook processing.
- Reconciliation test comparing ledger vs materialized balances vs provider settlement (staging cron + test fixture).
- Flag-off regression: delivery + marketplace + existing booking suites green.
- E2E staging journeys updated when flow changes.
- Load smoke for hot endpoints after Phase 4+; full load/chaos at Phase 8.
- Security checks: RBAC on all new endpoints, IDOR tests across riders/tenants, PII masking in logs, webhook signature tests, no secrets in repo.
- Documentation: API docs + runbook + migration/index manifest updated.

---

## 8. Key risks and open decisions (resolve in Phase 0/5)

1. Razorpay Route / RBI PA eligibility (turnover threshold + approval). Until live, do not pool rider fares in company current account; pilot with prepaid online only or wait. Owner: Finance.
2. GST/commission/TCS/TDS and Motor Vehicle Aggregator Guidelines (state base fares, 80% payout rule, bike-taxi permissions, permits, insurance). Owner: CA/Legal. State-specific flags in zone config.
3. Commission base definition (what is included/excluded) must be signed by finance before Phase 3 launches.
4. Insurance/liability for ride-hailing (passenger, driver, vehicle), prohibited items not applicable but cancellation/damage disputes are.
5. Data/privacy (DPDP Act): location trace retention, consent, erasure, data localization if any. Location history TTL/archival design.
6. Provider budget (routing/maps, SMS/WhatsApp DLT, push, payment MDR/Route fees) and fail-closed behavior in prod.
7. Whether to enforce rider subscription plan gating as delivery does; for local rides the earnings model is marginal commission with optional plan, so decouple ride eligibility from mandatory subscription unless plan explicitly required.
8. Payout fee pass-through amount and free instant/day policy; provider charges 0.15-0.30% + GST per instant transfer, so flat Rs 3-5 may lose money on large tickets -> cap or percentage.

---

## 9. File/module impact map (for implementation)

New (suggested paths under `car-rental-backend/src`):

- `rides/` controllers, services, schemas (`ride.schema.ts`), state machine, cancellation, completion, events.
- `rides/zones/` (`ride-zone.schema.ts`, serviceability controller/service).
- `rides/pricing/` (`ride-fare.rules.ts` pure, `rate-card.schema.ts`, quote token service).
- `rides/finance/` (`ride-financial.schema.ts`, commission slab counter, mobility ledger, compliance state, caps/online ratio rules).
- `rides/payments/` (payment mode selection, dynamic QR service, webhook processor; reuse `delivery/providers/razorpay-payment.provider.ts` or extract provider-neutral `payments/razorpay` shared module).
- `rides/settlements/` (linked account, split builder, transfer hold/release, webhook, reconciliation, payout fee policy).
- `rides/passes/` (customer pass schema, entitlement service, purchase).
- `common/mobility-dispatch/` (extracted generic wave/offer/lock/lease primitives; delivery keeps thin adapter).
- Frontend: `features/rides-customer/`, `features/rider/rides/` additions, `features/rides-admin/`.
- Docs: this file + ADRs + UAT script + runbooks.

Reuse without duplicating: `common/outbox`, `common/audit`, idempotency interceptor, `delivery/realtime` patterns, `delivery/notifications` transport, auth guards, `marketplace/locations` pincode data, provider validation/fail-closed patterns, `delivery/geo` H3 util.

---

## 10. Recommended first three moves

1. Commit/stash and understand the current dirty working tree; run baseline tests; tag a starting branch.
2. Run Phase 0: lock money conventions, commission base, API contract, and payment/settlement compliance path with finance.
3. Start Phase 1 chunks P1.1-P1.3 (zone config + rate cards + pure fare engine) because they are pure, low-risk, fully testable, and unblock quote/dispatch/payments.

Do not start UI or gateway integration before Phase 1-3 gates pass. Do not enable cash mode or split settlement until Phase 5 gate + finance/legal sign-off is recorded.
