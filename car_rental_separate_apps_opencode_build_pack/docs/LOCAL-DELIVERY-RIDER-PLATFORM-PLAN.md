# WheelHouse Advanced Marketplace & Hyperlocal Delivery — Master Plan

Date: 19 Dec 2026  
Status: **Architecture & Product Plan — plan only, no implementation yet**  
Scope: Advanced search for all modes, ≤40 km hyperlocal parcel delivery, rider matching/dispatch, strict anti-double-booking, realtime WebSocket/SSE tracking, multi-channel push notifications, separate Rider app, daily/weekly/monthly rider subscriptions, two-sided security, asset-class safeguards, observability, testing and small-chunk delivery plans.

Foundation reused from current WheelHouse application:
- 10 asset classes: car, bike, threeWheeler/auto, tempo, bus, truck, trailer, jcb, crane, equipment.
- 12 canonical roles + role sync + capability guards + tenant isolation.
- Pincode directory: 19,586 India PINs, 36 states/UTs, 170 catalog cities + localities/outskirts.
- Location JSONs + search suggestions + `?pincode=` filter.
- Public/guest marketplace, customer portal, vendor/tenant-admin/superadmin consoles.
- Quote/booking lifecycle, class-specific checkout, one-way rides, messaging, reviews/disputes, saved searches/alerts, trust console, ledger/settlements, enterprise reports + CSV, indicative display FX.
- Search overlay + skeletons + 3-mode map/list/compare + 36-page headed visual tour.
- Quality gate: 11/11 gates, 141 backend suites / 783 tests, 31 frontend files / 140 tests, 82/82 Playwright tests across 27 specs, 6/6 runtime probes.

---

## 1. Product goals, scope and non-goals

### 1.1 Goals

1. Make WheelHouse search advanced across **five modes**:
   - Find a vehicle
   - Where are you going? (place/route)
   - One-way trip
   - Round trip
   - **Local delivery ≤40 km** (new)
2. Make local delivery reliable from quote to proof-of-delivery, inspired by Rapido/Ola/Uber/Porter but engineered to eliminate their worst real-world failure modes.
3. Guarantee **zero double-booking** for both jobs and riders using atomic DB constraints + Redis locks + idempotency + assignment leases.
4. Deliver **live rider movement** over WebSocket with sequence numbers, reconnect/resume, adaptive GPS, map smoothing, SSE/polling fallback and urgent push notifications.
5. Build a **separate Rider app/workspace** with onboarding, KYC/docs, job offers, active job flow, proof upload, earnings/payouts and **Daily / Weekly / Monthly subscription plans**.
6. Make booking and handover secure on both sides (customer and rider/seller) with OTP, photos, audit, PII masking, fraud/spoof checks and dispute evidence.
7. Ship in **small, independently verifiable chunks** rather than risky big-bang phases.

### 1.2 Delivery scope

Phase 1: single pickup → single drop within 40 km road distance.

Later chunks:
- Multi-stop / multi-drop (ordered route, capacity-aware).
- Return trip / return-to-origin (RTO) from drop back to origin.
- Scheduled and recurring deliveries.
- B2B bulk manifests and recurring business accounts.
- COD collection + UPI QR fallback + remittance/reconciliation.
- Cold-chain / fragile / high-value declared insurance flows.

### 1.3 Delivery vehicle classes

- 2-wheeler (bike/scooter): documents, small parcels, food-safe bags.
- 3-wheeler (auto/cargo auto): medium parcels.
- Tempo / mini truck: larger parcels.
- Truck / trailer: heavy cargo (zone/access/no-entry timing restrictions apply).
- JCB/crane/equipment remain rental inventory; not default parcel-delivery classes.

### 1.4 Non-goals for first release

- No food ordering/menu marketplace.
- No global cross-border delivery.
- No fake live GPS: only authenticated rider device pings with freshness/accuracy checks.
- No fake payment or subscription activation: live billing requires external gateway + finance sign-off.
- No multi-country postal catalogue; India PIN-first.
- No native iOS/Android release in first code chunks unless decided later (PWA first, native later).

---

## 2. Real-world failure modes (Ola/Uber/Rapido/Porter) and WheelHouse engineered fixes

| Real-world pain point | Why it happens elsewhere | WheelHouse engineered fix |
|---|---|---|
| Rider accepts then calls and cancels (“Where are you going? Cash only?”) | Rider accepts without clear drop/fare/cash visibility; weak post-accept cancellation penalty | Upfront Drop + Road km + Weight + Net earnings + Payment mode card **before accept**; masked in-app chat only; escalating cooldown/penalty and priority-score drop for post-accept cancellations |
| Double-booking / ghost riders | Parallel dispatch waves/retries assign same rider/vehicle concurrently | Redis `SET lock:rider:{id} {jobId} NX PX 5000` + DB conditional update + **unique partial index** on active assignment (`riderId`, active states) + strictly 1 active job per rider unless batching explicitly enabled |
| Fare shock / hidden surge at drop-off | Meter runs silently on detours/unverified GPS drift | Server-signed upfront quote token with TTL + immutable pricing snapshot; extra wait/distance charges require geofence proof + explicit customer alert |
| Frozen map / jumping marker | Heavy polling, noisy GPS, dropped sockets | WebSocket + sequence numbers + adaptive GPS throttle + accuracy filter + map matching/snapping + client interpolation + SSE/polling fallback |
| Rider arrives wrong spot / fake “Arrived” tap | No geofence verification | Geofenced arrival (≤100 m) + mandatory pickup/drop OTP + timestamped GPS-watermarked photo proof |
| Empty return trips / slow outskirts matching | Greedy straight-line nearest rider ignores rivers/highways/U-turns | H3/geohash candidate buckets + road ETA scoring + dynamic radius waves + backhaul/chained dispatch near current drop |
| Rider app killed / weak network | No durable offer/lease state | Offer TTL + push + WS + assignment lease + heartbeat + controlled reassign + offline queue with idempotency |
| Customer unreachable / wrong address | No timer/RTO flow | Address validation + masked call/chat + waiting countdown + documented RTO/no-show flow |
| Oversized/prohibited goods | Rider discovers at pickup | Declared weight/dimensions/category + capacity recheck + prohibited-item attestation + photo flag + zero-penalty support review |
| COD fraud / failed cash | No proof/QR fallback | COD OTP confirmation + UPI QR fallback + remittance ledger/reconciliation |
| Subscription leakage | No dispatch gate | Dispatch checks active plan + fair-use quota + KYC/docs/vehicle validity before any offer |
| Multi-tenant data leak | Global queries without scope | Every query scoped by company/tenant/capability; IDOR/cross-tenant tests |

---

## 3. Existing foundation and integration points

Reuse:
- Marketplace seller/listing/booking/quote/messaging/saved-search/ledger/trust/dispute/enterprise-report modules.
- 12-role RBAC + capability guards + tenant isolation.
- Pincode directory + location JSON catalogue + suggestions.
- Search overlay, skeletons, map, compare, portals, consoles, quality gate, Playwright, audit chain.

Extend:
- Search state: `mode=delivery`, `lat`, `lng`, `radiusKm`, `weightKg`, `volumeCbm`, `pickupPincode`, `dropPincode`, `itemType`, `sameDay`, `loadingHelp`, `declaredValue`.
- New backend modules: `delivery`, `dispatch`, `riders`, `rider-subscriptions`, `rider-ledger`, `rider-payouts`, `tracking`, `proof`, `safety`.
- New identity path: separate rider auth namespace + linked customer/user identity; do not reuse staff cookies.
- New role decision: `RIDER`/`DELIVERY_PARTNER` is either added as a canonical role (requires role-sync test update) or kept as a separate rider identity. Recommended: separate rider auth + linked identity first.

---

## 4. End-to-end journeys

### 4.1 Customer journey

1. Open `/marketplace`; switch to **Local delivery** (5th tab).
2. Enter pickup/drop pincode, address or map pin; choose date/time slot.
3. Enter parcel type, weight, dimensions, helper/loading, fragile/cold-chain, declared value.
4. Serviceability API returns:
   - validated coordinates, road distance ≤40 km, ETA, eligible vehicle classes, prohibited-item check, pickup/drop zone IDs.
5. Select vehicle class → quote API returns itemized breakdown + signed quote token (TTL 5 min) + cancellation schedule + declared-value insurance disclosure.
6. Sign in or guest checkout; accept terms; book with idempotency key.
7. System creates job in `searching_rider`; dispatch sends offers.
8. Customer sees live tracking: offer status → rider assigned → en route pickup → arrived pickup → picked up → in transit → arrived drop → delivered.
9. Pickup/drop OTP + photo/signature proof; receipt, rating, dispute option.
10. Completion creates ledger/payout entries and audit events.

### 4.2 Rider journey

1. Open separate `/rider` app/workspace.
2. Phone OTP + device binding login; complete onboarding/KYC/docs/vehicles/zones/payout.
3. Buy Daily/Weekly/Monthly plan (gateway abstraction in dev/staging).
4. Start shift: optional randomised selfie/liveness check, permissions, go online.
5. Receive high-priority push + WS + in-app full-screen offer with countdown; sees pickup/drop area, road km, weight, net earnings and payment mode upfront.
6. Accept/decline; on accept gets full pickup/drop details, navigation and lease token.
7. Arrive pickup (geofence ≤100 m) → pickup OTP + parcel/seal/vehicle photos → in transit → arrive drop → drop OTP + photo/signature → complete.
8. Earnings/payout ledger, rating, subscription status/document expiry reminders; SOS/support available.

### 4.3 Admin/support/seller journey

- Live zone map: online/idle/busy riders, pending jobs, SLA countdowns, stale GPS/offline alerts, heatmap demand.
- Manual reassign with lease revoke + audit reason.
- Rider directory: KYC/docs/vehicles/subscription/performance/penalties/appeals/device sessions.
- Subscription plan CRUD + invoices + payout batches + reconciliation.
- Delivery job detail: timeline, assignment history, offers, proof, timeline audit, cancellation/refund/dispute.
- Seller delivery jobs for seller-owned fleet if seller participates.

---

## 5. Advanced search — all modes

### 5.1 Unified canonical search contract

One canonical state → URL → API across all modes (shareable, back-button safe, saved-search/alert compatible):

`mode, q, pincode, city, state, country, area, lat, lng, radiusKm, from, to, fromDate, toDate, fromTime, duration, passengers, assetClass, specs, weightKg, volumeCbm, withDriver, instantBook, oneWay, sellerType, minPrice, maxPrice, ratingMin, trustFlags, sort, page, limit`.

### 5.2 Search UI replacements (upgrading current search card)

| Current gap | Upgrade |
|---|---|
| No local delivery tab | Add **5th tab: Local delivery ≤40 km** |
| Pincode only as filter | Removable **pincode/radius chip** (`500081 · +10 km`) + “Near me” via geolocation permission |
| Fixed generic filters | **Schema-driven dynamic filter drawer** per asset class: car seats/fuel/transmission/AC; truck payload/body length; JCB boom/lift/shift; bus seats/permit/AC; trailer capacity/axles; equipment attachment/power |
| Price slider only | **All-in transparent price histogram** with unit label switching (`/hr`, `/day`, `/wk`, `/mo`, `/trip`) + toggle **Include GST + Fuel/Driver Bata** |
| Date-only picker | **Timestamp-aware picker** (`Date + Pickup Time + Return Time`) + automatic buffer gap (e.g. 1 hr cleaning/travel) between bookings |
| Generic verified badge | Trust/readiness quick chips: `RC/Insurance Verified`, `Zero Deposit`, `Free Cancellation`, `Live GPS Tracked`, `Instant Book` |
| Basic place suggestions | Typo tolerance + synonyms/aliases (`Bangalore/Bengaluru`, `Vizag`, `Bombay/Mumbai`, `Trivandrum`, post-office names) + Hindi/regional aliases where data exists |
| Search only covers city/area text | Geo radius search, road ETA ranking, nearest available first, distance bands/facets |

### 5.3 Mode matrix

| Mode | Inputs to add | Advanced filters | Ranking / UX |
|---|---|---|---|
| Find a vehicle | Keyword, pincode/local area, lat/lng/radius, class, make/model, registration | Seats, payload/tonnage, fuel, transmission, AC, driver/self-drive, hourly/daily/weekly/monthly, instant book, insurance, verified seller, rating, trust flags | Relevance + nearest + price + seller rating + response speed + availability |
| Place / where going | Origin pincode/locality/lat-lng, destination, date/time, radius | Distance band, nearby fleets, drop-off allowed, outstation permit, route ETA, availability window | Nearest available first, then price/rating, show ETA |
| One-way trip | From/To pincode/area/geo, date/time, passengers, luggage, parcel option | Stops, route match, seats left, class, instant book, recurring ride, return-trip match, fare/seat | Exact route first, nearby pickup points, ETA/stops |
| Round trip | From/To, start/end date-time, passengers | Multi-day pricing, driver stay, extra km, outstation allowance, multiple stops, itinerary notes | Transparent all-in quote, buffer gap, no hidden charges |
| Local delivery ≤40 km | Pickup/drop pincode/address/pin, item type, weight, dimensions, time slot | Vehicle capacity classes, loading/helper, fragile/cold-chain, same-day/scheduled, declared value | Shortest road distance + ETA + capacity fit + active rider count |

### 5.4 Search infrastructure

- **Geo data:** add `lat`/`lng` to listing locations + pincode centroids (lat/lng/accuracy/source) for 19,586 PINs.
- **Indexes:** MongoDB `2dsphere` + H3 hexagonal index (resolution 8/9) for hyperlocal clustering + geohash buckets.
- **Road distance/ETA:** routing provider abstraction (OSRM/Google Routes/Mapbox) with Haversine fallback explicitly labelled approximate; cache route ETA briefly.
- **Serviceability layer:** `serviceZones` with polygons, hub radius, max 40 km road distance, vehicle-class restrictions, cutoff times, no-entry heavy vehicle hours.
- **Suggestions:** merge country/state/city/localities/outskirts/PINs/post-office names/vehicles/categories; typo tolerance; synonyms; regional aliases; popular pincodes; recent searches/bookings.
- **Facets:** filter-aware counts per tenant/query; add distance band, rating, trust flags, vehicle capacity, delivery slot, pincode facets.
- **Ranking:** weighted score = availability + road ETA/distance + price fit + seller/rider rating + response SLA + instant book + trust flags; tenant-configurable weights.
- **Performance targets:** suggestions p95 < 200 ms; search p95 < 500 ms; cache facets/suggestions; move to OpenSearch/Meilisearch/Atlas Search only when scale requires.
- **Discovery UX:** “Near me”, recently viewed, price-drop alerts, saved addresses, saved searches, compare, map/list sync, radius drawing, availability heatmap, route preview, skeleton + 1.5s search overlay.
- **Honesty:** no fake availability/ETA/distance; label approximate estimates clearly.

---

## 6. Hyperlocal delivery ≤40 km — architecture

### 6.1 Serviceability check

`POST /public/marketplace/delivery/serviceability`

Input: pickup/drop pincode/address/lat-lng, weight kg, dimensions L×W×H, item category, pickup slot.

Output:
- `serviceable` boolean + reason code
- road distance (must be **strictly ≤40 km**; straight-line fallback labelled approximate)
- ETA range
- eligible vehicle classes (2W/3W/TEMPO/MINI_TRUCK)
- prohibited-item check
- pickupZoneId/dropZoneId
- address validation confidence/geocode provider used

Policy: if road routing provider unavailable, fail closed for production dispatch or allow admin-configured approximation flag; never silently promise 40 km accuracy.

### 6.2 Transparent quote engine

`POST /public/marketplace/delivery/quote`

```
Total Fare = Base Fare
           + (Road Km × Per-Km Rate)
           + Weight / Volume Slab
           + Helper / Loading
           + Fragile / Cold-Chain
           + Tolls / Parking / Waiting
           + Night / Slot fee (if configured)
           + GST
```

Return:
- signed immutable quote token with strict TTL (5 min for delivery; 10 min for rentals)
- full line-item breakdown
- cancellation fee schedule
- declared-value insurance disclosure
- quoted route/distance snapshot
- vehicle capacity fit confirmation
- quote usage flags (`usedAt`, one-booking binding)

### 6.3 Delivery domain collections

| Collection | Key fields |
|---|---|
| `serviceZones` | zoneId, companyId, name, city, pincodes[], polygonGeoJson, maxRoadKm (40), vehicleClasses[], cutoffTime, timezone, active |
| `pincodeCentroids` | pincode, lat, lng, accuracy, stateCode, district, city, source |
| `deliveryPricingRules` | companyId, zoneId, vehicleClass, baseFare, perKm, minKm, weightSlabs[], volumeSlabs[], loadingFee, helperFee, waitingFeePerMin, fragileFee, coldChainFee, nightFee, taxPct, cancellationPolicy, activeFrom/To |
| `deliveryQuotes` | quoteId, quoteTokenHash, companyId, pickup, drop, distanceKm, durationMin, vehicleClass, parcel, lineItems[], subtotal, tax, total, payoutPreview, pricingRuleSnapshot, expiresAt, usedAt, createdBy |
| `deliveryJobs` | jobId, jobNumber, companyId, customerId, customerUserId?, sellerId?, status, pickup, drop, stops[], parcel, vehicleClass, schedule, pricingSnapshot, quoteId, payment, assignment, proofOfPickup, proofOfDrop, timeline[], riskFlags[], version |
| `deliveryStops` | stopId, jobId, sequence, type(pickup/drop), address, geo, contact, otpHash, status, arrivedAt, completedAt, proofRefs[], notes |
| `deliveryParcels` | parcelId, jobId, category, description, weightKg, dimensions, declaredValue, fragile, coldChain, prohibitedAttestation, photos[] |
| `deliverySlots` | zoneId, date, startTime, endTime, capacity, booked, cutoffAt, vehicleClassRules |
| `deliveryOffers` | offerId, jobId, riderId, score, wave, expiresAt, status(sent/accepted/declined/expired/cancelled), sentAt, respondedAt, deviceId |
| `deliveryAssignments` | assignmentId, jobId, riderId, leaseToken, leaseExpiresAt, status, assignedAt, acceptedAt, pickedUpAt, deliveredAt, version |
| `proofOfDelivery` | jobId, stopId, stage, otpVerified, photos[], signatureUrl, geo, capturedAt, capturedBy, deviceId, hash, watermark |
| `deliveryEvents` | append-only: eventId, jobId, type, actor, at, payload, sequence, correlationId |
| `deliveryDisputes` | disputeId, jobId, reason, evidence[], status, resolution, refundAmount, openedBy, slaDeadline |
| `codCollections` | jobId, amountDue, amountCollected, method(cash/upi_qr), upiRef, collectedAt, remittedAt, remittanceRef, variance |
| `rtoCases` | jobId, stopId, reason, timerStartedAt, attempts[], status, returnFare, proof[] |

### 6.4 Edge cases and safeguards (must be coded/tested)

1. **No rider available:** auto-expand waves → notify customer options (wait/reschedule/cancel/refund) → support alert.
2. **Wrong address / customer unreachable:** masked call/chat attempts logged → waiting countdown (e.g. 10 min) → documented RTO/no-show flow with fare/proof.
3. **Oversized/prohibited goods:** rider flags with photo proof; zero-penalty cancellation + support review; prohibited-item attestation at booking.
4. **Multi-drop/COD failure:** per-stop OTP, partial delivery support, UPI QR fallback for COD, remittance reconciliation.
5. **Rider cancels after accept:** automatic re-dispatch, penalty/cooldown workflow, audit evidence.
6. **GPS stale/lost before pickup:** heartbeat timeout alert → support controlled reassign with lease revoke.
7. **Partial damage/dispute:** proof-of-delivery photos, declared value, dispute SLA and refund/reserve policy.
8. **Weather/zone overload/provider outage:** fallback queue/capacity flags, customer ETA revision, incident runbook.

---

## 7. Dispatch, rider matching and strict anti-double-booking

### 7.1 Hard eligibility gate (must pass ALL)

1. Rider active, not suspended; KYC approved; required documents valid/not expired.
2. Active Daily/Weekly/Monthly subscription covers job start window, company/zone and vehicle class; fair-use quota not exceeded.
3. Vehicle capacity ≥ parcel weight/volume; vehicle active and class allowed.
4. Rider online, `acceptingJobs=true`, heartbeat fresh (≤30–45s).
5. `currentActiveJobCount == 0` unless explicit batching enabled; chained dispatch only if rider is within 500 m / 2 min of finishing current drop and policy allows.
6. Location accuracy acceptable (≤150 m), not stale/spoofed.
7. Distance/ETA within current wave and promised slot.
8. Not in post-cancellation/decline cooldown, penalty hold or support block.
9. Zone/serviceability active for pickup/drop.

### 7.2 Weighted rider matching score

Hard filter first, then rank candidates:

```
score =
  roadEtaToPickupScore        (weight 30%)
+ headingAlignmentScore       (10%)
+ capacityFitScore            (10%)
+ ratingScore                 (15%)
+ acceptanceRateScore         (5%)
+ completionRateScore         (10%)
+ subscriptionPriorityBonus   (5–10% by plan)
+ idleFairnessScore           (5%)
+ zoneFamiliarityScore        (5%)
- staleLocationPenalty
- recentCancellationPenalty
- activeWarningsPenalty
```

Rules:
- Use road ETA when routing provider available; Haversine fallback with clear approximation.
- H3/geospatial buckets retrieve candidates first; exact road ETA only for top N.
- Exclude riders who recently declined/expired the same job (cooldown).
- Cap consecutive offers to top riders; boost idle/high-rating riders for fairness.
- Subscription priority influences score/wave modestly only; never bypass KYC/docs/capacity/zone checks.

### 7.3 Wave-based dispatch + auto reassign + backhaul

- **Wave 1 (0–15s):** top 1–3 highest-scoring riders within ~2 km / 5–8 min ETA; offer TTL 15s with full upfront card.
- **Wave 2 (15–35s):** expand radius to ~5 km if declined/timed out.
- **Wave 3 (35–60s):** expand to ~10 km / zone cap + optional rider incentive prompt only if configured/opted in.
- **Backhaul/chained dispatch:** riders within 500 m / 2 min of finishing current drop can receive queued next job; dispatch checks capacity/lease and customer confirmation rules.
- **Sequential vs micro-batch:** default sequential top-1; micro-batch 2–3 allowed with atomic first-commit-wins and immediate `OFFER_ALREADY_TAKEN` to losers with zero penalty.
- **Auto re-dispatch:** wave exhaustion, decline/expiry, rider cancel, stale GPS, support reassign; audit each transition.
- **Offer payload before accept:** pickup/drop area (not full customer address/phone), road km, weight, item category, fare/earnings, expiry. Full address/contact revealed only after accept.

### 7.4 Zero double-booking guarantee (three layers)

**Layer 1 — Application invariants**
- Job state machine; idempotency keys on accept/decline/cancel/OTP/payment endpoints; offer expiry enforced by server clock.

**Layer 2 — Atomic DB guards**
- Redis acquisition during accept:
  `SET lock:rider:{riderId} {jobId} NX PX 5000`
- DB conditional update:
  ```sql
  UPDATE rider_state
  SET status = 'BUSY', active_job_id = :jobId, version = version + 1
  WHERE rider_id = :riderId
    AND status = 'ONLINE'
    AND active_job_id IS NULL
    AND version = :expectedVersion;
  ```
- Unique partial index on active `deliveryAssignments(jobId)` and active `deliveryAssignments(riderId)`.
- Insert assignment, update job state, invalidate other offers, update rider availability, write outbox event in one transaction; rollback all on failure.
- Accept request idempotency key prevents retry duplicates.

**Layer 3 — Assignment lease**
- Every assignment carries `leaseToken` + `leaseExpiresAt`; rider location/state/proof mutations must include matching lease.
- Stale device/reassigned rider cannot mutate job after lease revoke.
- Support reassign revokes old lease, writes audit, notifies both sides.

### 7.5 Concurrency verification checklist

- 100 riders accept same offer simultaneously → exactly 1 succeeds; 99 receive clean `409/OFFER_ALREADY_TAKEN`.
- Same rider accepts two different jobs simultaneously → exactly 1 succeeds.
- Duplicate accept retry → same result, no second assignment.
- Offer expiry vs accept at same timestamp → server time decides; expired returns clean rejection.
- Rider cancel vs customer cancel race → deterministic terminal state, no orphan assignment/charge.
- Support reassign vs old rider reconnect with old lease → old lease rejected.
- Network retry storm on booking/accept → idempotency prevents duplicates.
- Ledger/outbox exactly-once effect under worker retry.

---

## 8. Realtime WebSocket, SSE fallback, GPS and push notifications

### 8.1 Transport architecture

- Primary: WebSocket gateway (Socket.IO or native WS) with JWT handshake, Redis Pub/Sub adapter for stateless multi-node scaling.
- Fallback: Server-Sent Events (SSE) and adaptive HTTP polling when WebSocket drops; in-app inbox + push + SMS fallback for critical events.
- Connection hygiene: heartbeat every 15s, exponential backoff reconnect, monotonic `seq` per job/rider stream, drop stale/out-of-order client packets, resume missed events from last sequence.

### 8.2 Rooms/channels

- `job:{jobId}` — customer + assigned rider + authorized admin/support; role-masked payloads.
- `rider:{riderId}` — private offers, cancellations, subscription/doc alerts.
- `zone:{zoneId}` — throttled demand heatmap/ops only for admins.

### 8.3 Event contract

- `rider:location_update` — `{ riderId, jobId, lat, lng, heading, speed, accuracy, batteryPct, seq, ts }`.
- `job:offer` — `{ offerId, jobId, pickupArea, dropArea, distanceKm, fare, earnings, weightKg, itemType, paymentMode, expiresAt }`.
- `job:offer_closed` — `{ offerId, reason: accepted|declined|expired|taken|cancelled }`.
- `job:state_changed` — `{ jobId, prevState, nextState, otpRequired, etaSec, seq, ts }`.
- `chat:message` — masked in-app messages with quick replies and location pin.
- `rider:presence` — `ONLINE|BUSY|IDLE|OFFLINE`; auto-offline after heartbeat miss threshold.

### 8.4 Adaptive GPS, filtering and map UX

- Online idle: every 15–30s or >50 m movement.
- En route pickup / in transit: every 2–4s or >10 m movement.
- Background: Android foreground service / iOS significant location updates (native later; document PWA limitations).
- Reject noisy pings accuracy >50 m; detect impossible speed jumps/teleport; mock-location flags where platform allows; device binding.
- Map quality: Kalman/least-squares smoothing + map snap to route polyline; client dead-reckoning interpolation between 2–4s pings; never jump backward with out-of-order seq.
- Geofenced arrival: arrive action allowed only within ≤100 m of pickup/drop (configurable tolerance); server records geo/accuracy/time; outside geofence shows clear error/support option.
- Privacy: customer sees active job location only, not rider full history; rider location history retention limited; tracking tokens job-scoped, expiring/revocable.
- Offline queue: OTP verification, photos, status taps stored in IndexedDB/SQLite; sync with idempotency keys on reconnect.

### 8.5 Push / multi-channel alert matrix

| Event | Customer | Rider | Transport(s) |
|---|---|---|---|
| Job booked/searching | “Finding a rider…” | — | WS + in-app |
| Offer received | — | Full-screen/high-priority push + sound/vibration + WS modal; TTL countdown | FCM data-only high-priority / APNs critical alert sound + WS + local notification |
| Offer taken/expired | — | In-app only | WS |
| Rider assigned | Push + WS + tracking link | Push/WS assignment confirmed | Push/WS/SMS optional |
| En route pickup / arrived pickup | WS + push optional / push | Navigation deep link / pickup OTP prompt | WS + push |
| Picked up / in transit | Push + WS | — | Push/WS |
| Arrived drop / delivered | Push + WS + receipt + rating prompt | Drop OTP prompt / earnings push | Push/WS |
| No rider found / SLA breach | Push + support action | — | Push/WS/admin |
| Subscription expiring/expired | — | Push at D-3/D-1/D0 + in-app banner | Push/WS |
| Document expiry | — | Push at D-30/D-7/D-1 | Push + in-app |
| OTP fallback/tracking link (non-app) | SMS/WhatsApp DLT template | SMS/WhatsApp DLT template | SMS/WhatsApp BSP |
| Payment/renewal success/failure | — | Push + invoice link | Push/WS |

Dedup/ordering: every notification carries `notificationId` + `eventSeq`; client drops stale events (e.g. “Rider on the way” after “Completed”). Critical offers expire at `expiresAt`; retries via DLQ; invalid device tokens pruned on provider feedback.

---

## 9. Booking state machine & two-sided security

### 9.1 Delivery/ride state machine

```
quoted
  → booked → searching_rider
      ├─ offer_pending (internal)
      ├─ rider_assigned → en_route_pickup → arrived_pickup
      │     → picked_up → in_transit → arrived_drop → delivered → closed
      ├─ no_rider_found → retry_wave / reschedule / cancelled / refunded
      ├─ cancelled_by_customer (policy refund)
      ├─ cancelled_by_rider (auto re-dispatch + penalty/audit)
      ├─ rto_in_progress → rto_completed / disputed
      └─ failed / disputed / refunded
```

Every transition validates actor+state+lease+policy, writes job event + audit + outbox in one transaction, uses optimistic `version`, and rejects invalid transitions with `409`.

### 9.2 Two-sided security matrix

| Side | Controls |
|---|---|
| Customer | Phone/email verification, optional KYC for high-value loads, device binding, rate limits, transparent cancellation/refund policy, pickup/drop OTP, timestamped photo proof, review only after completion, dispute evidence |
| Rider / seller | KYC/KYB, RC/insurance/PUC/permit/document expiry checks, vehicle inspection photos, **randomised selfie/liveness check at shift start**, response SLA, payout reserve/hold, quality score, penalties/appeals |
| Both | Masked in-app chat/calls (no personal phone leak before/after policy), **SOS emergency button with live location share**, immutable audit logs, tenant isolation, RBAC/capability guards, PII encryption/masking, MFA for staff, signed webhooks, proof hashes |
| Platform | Webhook signature/replay protection, OTP rate limits/TTL/single-use/hash, fraud/spoof/velocity rules, duplicate-photo hash detection, prohibited-goods policy, insurance/declared-value disclosure |

### 9.3 Asset-class-specific anti-fraud safeguards

- **Self-drive car/bike:** mandatory 360° pre-ride and post-ride inspection photos (scratches, fuel/battery gauge, odometer) + digital e-sign + handover OTP before keys unlock.
- **Commercial/heavy equipment (truck, trailer, JCB, crane, equipment):** shift log + machine hour-meter photo proof at shift start/end + geofence-backed idle/waiting timer + operator/attachment verification.
- **Bus/tempo:** passenger manifest, permit/insurance docs, driver licence verification, seat capacity.
- **Local delivery:** parcel condition/seal photos, prohibited-item attestation, declared value/insurance disclosure, COD OTP + UPI QR fallback.
- **Rider plans:** dispatch gate verifies active subscription + KYC/RC/insurance/PUC + zone/capacity/quota before offer; in-flight job may complete if plan expires mid-job, new offers blocked.

---

## 10. Rider app + Daily / Weekly / Monthly subscriptions

### 10.1 Separate workspace/app

- Separate entry point (PWA first, native later) with `/rider/*` API namespaces:
  `/rider-auth/*`, `/rider/jobs/*`, `/rider/subscriptions/*`, `/rider/earnings/*`, `/rider/documents/*`, `/rider/support/*`.
- Own auth: phone OTP + device binding + short-lived access token + rotating refresh + revoke old devices. Never share staff/admin cookies.
- Link rider identity to customer/user for payouts/KYC, but rider permissions are separate.

### 10.2 Onboarding

Phone OTP → profile/emergency contact → KYC + selfie/liveness → vehicle RC/insurance/PUC/permit → zone/city → payout/bank (masked) → plan purchase → prohibited-item/safety acknowledgement → device/location/notification permissions → activation checklist → online only when all mandatory checks pass.

### 10.3 Subscription plans

- **Daily** — 24h from activation (or calendar day; pick one and document; recommended rolling 24h, IST display/invoice boundaries).
- **Weekly** — 7×24h.
- **Monthly** — 30×24h or explicit calendar-month billing rule (pick one, test edges).

Plan attributes: code, name, durationType, durationHours, price, GST, vehicleClasses[], zoneIds[], jobQuotaFairUse, commissionRate/override, priorityDispatchWeight, autoRenewAllowed, gracePeriod, refundPolicy, activeFrom/To, tenant/company scope.

Lifecycle: `scheduled → active → renewal_due → grace → past_due → expired`, plus `cancelled_at_period_end`, `admin_suspended` (audit). Idempotent webhook renewals with retry/backoff; only one active plan per rider in Phase 1; upgrade/downgrade via explicit plan change/proration rules.

Dispatch gate:
- active subscription covers job start window + zone + vehicle class + quota,
- KYC/docs/vehicle valid,
- if plan expires during active job, allow current job completion; block new offers.

### 10.4 Rider earnings/payouts

- On completion create `riderLedgerEntries` earning (payout minus commission/platform fee) with snapshot.
- Incentives (zone/streak/peak), penalties only via policy engine + appeal workflow + audit; corrections via reversing entries never edits/deletes.
- Payout batches + bank/UPI provider reference + reconciliation report.
- Rider dashboard: today/week/month earnings, completed jobs, rating, acceptance/completion, plan status, next renewal, document reminders.

### 10.5 Rider app screens

Onboarding/KYC → Plan store + renew + invoices → Shift toggle (selfie check, go online/offline/pause) → Dashboard → Full-screen offer with countdown and upfront drop/fare/weight/payment mode → Active job map/navigation → Geofenced pickup/drop OTP + photo/signature → Earnings/ledger/payouts → Documents/expiry reminders → SOS/support/disputes → Notifications/inbox.

---

## 11. APIs (proposed)

### 11.1 Public/customer delivery APIs
- `POST /public/marketplace/delivery/serviceability`
- `POST /public/marketplace/delivery/quote`
- `POST /public/marketplace/delivery/book` (Idempotency-Key required)
- `POST /public/marketplace/delivery/bookings/lookup`
- `POST /public/marketplace/delivery/:id/cancel`
- `GET /public/marketplace/delivery/track/:token`
- `POST /public/marketplace/delivery/:id/proof/verify`
- `POST /public/marketplace/delivery/:id/dispute`
- `POST /public/marketplace/delivery/:id/rate`
- `POST /public/marketplace/delivery/:id/cod/upi-confirm`

### 11.2 Rider APIs
- Auth: `POST /rider/auth/otp/request`, `POST /rider/auth/otp/verify`, `POST /rider/auth/refresh`, `POST /rider/auth/logout`
- Profile/docs: `GET/PATCH /rider/me`, `POST/GET /rider/documents`, `POST/GET /rider/vehicles`
- Availability: `POST /rider/availability/online|offline|pause`, `POST /rider/location`, `POST /rider/shift/selfie-verify`
- Offers/jobs: `GET /rider/offers`, `POST /rider/offers/:id/accept|decline`, `GET /rider/jobs/active`, `GET /rider/jobs/:id`, `POST /rider/jobs/:id/arrived-pickup|pickup-verify|arrived-drop|deliver-verify|fail|rto`
- Safety: `POST /rider/sos`, `GET /rider/notifications`, `POST /rider/devices`
- Subscriptions: `GET /rider/subscription/plans`, `POST /rider/subscription/plans/:code/purchase`, `GET /rider/subscription/current`, `POST /rider/subscription/cancel`, `GET /rider/subscription/invoices`
- Earnings: `GET /rider/earnings/summary`, `GET /rider/ledger`, `GET /rider/payouts`
- Chat/masked call session: `GET/POST /rider/jobs/:id/chat`, `POST /rider/jobs/:id/call-session`

### 11.3 Admin/support/seller APIs
- Zones/pricing/slots: `/admin/delivery/zones`, `/admin/delivery/pricing-rules`, `/admin/delivery/slots`
- Jobs/ops: `/admin/delivery/jobs`, `/admin/delivery/jobs/:id`, `/admin/delivery/jobs/:id/reassign`, `/admin/delivery/ops/live`, `/admin/delivery/disputes`, `/admin/delivery/rto`, `/admin/delivery/cod/remittance`
- Riders: `/admin/riders`, `/admin/riders/:id/verify|suspend`, `/admin/riders/:id/subscriptions|penalties`, `/admin/rider-plans`, `/admin/rider-payouts`
- Seller: `GET /seller/delivery/jobs` (seller-owned fleet participation)
- Webhooks: payment, KYC, routing/geo provider where needed; HMAC signature + replay protection.

---

## 12. UI implementation plan

### 12.1 Customer
- Search hub: 5th tab Local delivery, radius/pincode chip, all-in price histogram, GST/bata toggle, timestamp picker + buffer gap, trust/readiness chips, schema-driven dynamic filters.
- Delivery flow: pickup/drop address cards + pincode/locality suggestions + map pin correction; parcel form (category, weight/volume presets, helper/loading, fragile/cold-chain, declared value); serviceability result card; vehicle class cards; transparent quote breakdown; booking confirmation with OTPs/tracking link.
- Tracking: live map with smooth marker/ETA/status stepper; masked chat/call; proof; invoice; cancel/dispute/rate; skeleton/overlay/empty/error states; mobile bottom sheet.

### 12.2 Rider
- PWA/native app shell with Plan store, shift toggle, dashboard, full-screen offer modal, active job navigation, proof capture, earnings/ledger, documents, SOS/support, notifications.
- Offline queue + reconnect banner + battery-aware GPS behavior.

### 12.3 Admin/support
- Live zone map (online/idle/busy riders, pending jobs, SLA timers, stale GPS alerts, demand heatmap).
- Job detail/timeline/assignment history/lease/offers/proof/reassign/refund/dispute/RTO/COD remittance.
- Rider verification/subscription/performance/penalty/appeal/device sessions.
- Plan CRUD + invoices + payout batches + reconciliation reports.

---

## 13. Security, trust, fraud and compliance

- Separate rider auth namespace; short-lived tokens, refresh rotation, device binding, revoke, MFA for staff.
- RBAC/capability guards + tenant/company scope on every query; explicit IDOR/cross-tenant tests.
- Encrypt PII at rest (phone/address/bank); mask in logs/UI; masked calls/chat; no raw rider phone/address before accept.
- Payment webhook signature verification + replay protection + server-side amount validation against pricing snapshot; never trust client amounts.
- OTP hashed at rest, TTL, single use, attempt limits, no OTP in logs.
- Location privacy: active-job only, tracking token expiry/revoke, location retention policy.
- Fraud/spoof: impossible speed/teleport detection, mock-location flag, device changes mid-job, repeated cancellation/decline, duplicate proof image hash, velocity/address anomalies, blacklists.
- Append-only audit/events for job, assignment, offer, proof, plan, ledger, admin override, payout; correlation ID.
- Compliance boundaries needing human sign-off: goods-in-transit insurance, prohibited-items policy, liability terms, DPDP/data retention, GST invoicing, rider engagement/contractor classification, payout/tax reporting.

---

## 14. Observability, SLOs and runbooks

Metrics:
- Dispatch: time-to-first-offer p50/p95, time-to-assign p50/p95, offer acceptance/decline/expiry, no-rider rate, reassign rate, backhaul/chained match rate.
- Safety invariants: **double-assignment count = 0**, duplicate-booking rejected count, lease conflicts, invalid state transitions = 0.
- Realtime: WS connect success, reconnect rate, event latency p95, stale GPS rate, SSE/polling fallback rate, push delivery/failure rate, notification dedupe/drop count.
- Delivery: pickup/drop on-time, completion rate, cancellation rate by side/reason, RTO rate, COD variance, dispute rate, proof capture success.
- Rider: online utilization, acceptance/completion/cancellation, rating, subscription active/expired, renewal success, earnings/payout reconciliation.
- Platform: outbox lag, DLQ depth, reconciliation mismatches, audit-chain verification, API error/latency.

SLO examples:
- 99.9% API availability for book/offer/tracking endpoints.
- Assignment p95 < 60–90s in covered zones; no-rider alert within 2 min.
- Location fan-out p95 < 1s within region; critical push attempts logged with fallback.
- Zero double-assignment under all concurrency/chaos tests.

Runbooks:
- No riders online/zone overload, stale GPS/offline rider, stuck job, double-assignment alert (should never fire), payment webhook failure, payout/ledger mismatch, subscription expiry surge, maps/routing/push/payment/KYC provider outage, RTO/dispute escalation.

Load/chaos/reconciliation:
- Kill WS mid-job/reconnect; Redis/WS node restart; duplicate accepts/cancels; Mongo lock contention; provider timeout injection.
- 500–5,000 synthetic concurrent zone jobs; 30+ min soak; backup/restore + outbox replay + ledger reconciliation.

---

## 15. Testing and Definition of Done

1. Unit tests: pricing slabs, capacity, serviceability, matching score, subscription expiry, OTP, state transitions, geo validation.
2. Property tests: fare never negative, 40 km boundary, weight/volume limits, one-active-job invariant, renewal boundaries, sequence monotonicity.
3. Concurrency tests: 100 parallel accepts on one job/rider, duplicate retries, expiry/accept race, cancel/reassign race, lease token rejection.
4. Integration tests: Mongo transactions/indexes, Redis lock/Geo/PubSub, outbox worker, payment/KYC/routing adapters mocked + contract-tested.
5. Realtime tests: socket auth/rooms, reconnect/resume, presence expiry, SSE/polling fallback, push fallback, stale spoof detection, geofence arrival.
6. Playwright multi-context E2E: customer booking + rider separate context onboarding/plan/go online/offer accept/pickup-drop OTP+photo → customer live status/receipt; admin reassign; subscription expiry gate; mobile/PWA offline; skeleton/overlay/error states.
7. Security tests: IDOR/cross-tenant, token/device revoke, webhook signature/replay, rate limits, upload validation, GPS spoof flags, PII masking, OTP brute-force limits.
8. Load/soak/chaos: dispatch at target scale, provider timeouts, backup/restore, reconciliation.
9. Quality gate: new specs included, bundle budgets updated, static checks, lint/typecheck/build/unit/e2e/runtime green; 30–45s headed visual tour screenshots for every new surface; pen-test + UAT sign-off before production.

Definition of Done for every chunk:
- Implementation + migrations/indexes (if data) + API/UI + validation/error states.
- Unit + integration + concurrency (if applicable) + Playwright/E2E coverage.
- Audit/events + observability metrics + feature flag + rollback notes.
- Docs/OpenAPI updated + security review for new inputs.
- No fake live provider claims; dev/staging adapter labelled.
- Quality gate green and no regression in existing 11/11 gates.

---

## 16. Small-chunk implementation plan

Each chunk is intentionally small (target 1–5 working days depending on team size) and independently verifiable. Do not start a chunk until its dependencies are green.

### Track 0 — Decisions, contracts and provider abstractions

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 0.1 | Confirm open decisions | Written decisions for single vs multi-drop, 40 km road rule, contractor model, commission/subscription, COD, daily window, launch classes/zones, insurance/legal model | Signed decision record in docs; unresolved items listed with owners | 1–2d |
| 0.2 | API contracts | OpenAPI specs for delivery serviceability/quote/book/track, rider auth/jobs/offers/plans, admin delivery/riders; shared DTOs | Contract lint passes; generated client types compile; versioning headers defined | 2–3d |
| 0.3 | Provider abstraction layer | Interfaces + dev adapters for routing/geo, push, OTP SMS/WhatsApp, payment, KYC, map tiles; feature flags/env validation | Dev adapters return deterministic fixtures; production fails closed if keys missing; env checklist | 2–3d |
| 0.4 | Data/migration plan | Collection/index migrations, unique partial indexes, rollback plan, retention policy for location history/PII | Migration dry-run on staging copy; index creation verified; rollback tested | 2d |

### Track 1 — Search upgrades (all modes)

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 1.1 | Geo data foundation | `lat`/`lng` on listing locations + pincode centroids for 19,586 PINs + 2dsphere/H3 fields/indexes | Geo query returns precise pincodes; index explain uses geo/H3; data integrity test | 2–3d |
| 1.2 | Unified search contract + 5th tab | Add `mode=delivery`, `lat/lng/radiusKm`, delivery parcel fields; URL round-trip tests; 5th tab UI shell | URL/back/saved-search roundtrip tests; mode persists; no regression existing 4 modes | 2–3d |
| 1.3 | Pincode/radius chips + Near me | Removable `PIN · +10 km` chip, geolocation permission flow, fallback manual pincode | Chip toggles URL/API; permission denial handled gracefully; Playwright test | 2d |
| 1.4 | Schema-driven dynamic filters | Per-asset-class filter definitions (seats/fuel/transmission/AC, truck payload/body, JCB boom/lift/shift, bus permit, trailer capacity/axles, equipment fields) | Selecting each class swaps correct filters; filter params validated; e2e all classes | 3–4d |
| 1.5 | All-in price histogram + GST/bata toggle | Unit switching `/hr,/day,/wk,/mo,/trip`; include GST/fuel/driver-bata toggle; API fields for all-in estimate | Slider bounds update with filters/toggle; API lacks hidden charges; tests | 2–3d |
| 1.6 | Timestamp-aware picker + buffer gap | Date + pickup/return time; hourly buffer config; validation prevents overlaps | Pickup/return time persisted; buffer blocks conflicting slots; e2e | 2–3d |
| 1.7 | Trust/readiness chips + trust facets | `RC/Insurance Verified`, `Zero Deposit`, `Free Cancellation`, `Live GPS Tracked`, `Instant Book`; backend facet/source mapping | Facets accurate; selected chips reflected URL/results; tests | 2–3d |
| 1.8 | Suggestions intelligence | Typo tolerance + synonyms/aliases (`Bangalore/Bengaluru`, `Vizag`, `Bombay/Mumbai`), post-office/PIN/localities/outskirts/vehicles/categories grouping | Ranked suggestions for aliases/typos/pincodes; p95 target measured; tests | 2–3d |
| 1.9 | Geo/road-ETA ranking + caching | Ranking score with road ETA fallback; cache suggestions/facets; p95 benchmark script | p95 suggest <200ms/search <500ms in staging sample; cache invalidation test | 2–3d |

### Track 2 — Delivery serviceability, quote and booking foundation

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 2.1 | Service zones + pricing rule models/admin CRUD | `serviceZones`, `deliveryPricingRules`, `deliverySlots` schemas/indexes/CRUD APIs + admin validation | Zone overlap/validation tests; admin can CRUD; audit written | 3d |
| 2.2 | Address/geo validation + pincode distance primitives | Address capture/pincode centroid lookup; Haversine + provider adapter; confidence/accuracy fields | Known pincode distance sanity tests; invalid/ambiguous address errors clear | 2–3d |
| 2.3 | Serviceability API + road-distance ≤40 km cap | `POST /delivery/serviceability` with provider abstraction, zone/vehicle-class/prohibited checks, ETA, fail-closed policy | Within/outside 40 km boundary tests; provider failure behavior tested; API tests | 3d |
| 2.4 | Transparent quote engine + signed token TTL | Formula slab engine, line items, GST, cancellation schedule, declared-value disclosure, signed token hash/TTL/one-use | Property tests (no negative fares, slab boundaries); expired/tampered/used token rejected | 3–4d |
| 2.5 | Delivery job/stop/parcel models + state machine + events/outbox | Collections, state machine service, event log, outbox table/worker skeleton, optimistic version | Valid/invalid transitions tested; outbox written transactionally; retry idempotent | 3–4d |
| 2.6 | Idempotency middleware + atomic booking lock | `Idempotency-Key` storage/hash/TTL, booking transaction with lock/lock keys, unique constraints | Duplicate POST returns same response; concurrent duplicate creates one job; tests | 3d |
| 2.7 | Delivery booking API + payment abstraction | `POST /delivery/book` + status lookup, dev payment adapter/no-op with explicit disclosure | Booking from quote succeeds; tampered/expired quote rejected; ledger/payment intent stub | 3d |
| 2.8 | Delivery edge-case policy engine | No-rider, wrong address/unreachable timer, oversized/prohibited flag, self-fail, RTO skeleton, waiver rules | Policy matrix unit tests; states/audit entries correct; admin override audited | 3d |
| 2.9 | Delivery customer UI | Form for pickup/drop/parcel/slot, serviceability result, quote breakdown, vehicle class cards, booking confirm, tracking link, skeleton/overlay/error states | Playwright happy path + validation/concurrency-failure states; mobile viewport | 4–5d |

### Track 3 — Rider matching, dispatch and anti-double-booking

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 3.1 | Rider models + eligibility fields + geospatial indexes | `riders`, `riderAvailability`, `deliveryAssignments`, `deliveryOffers`; H3/2dsphere indexes; unique partial indexes | Schema/index tests; unique active-assignment conflict test at DB level | 3d |
| 3.2 | Hard eligibility gate service | Active plan/docs/vehicle capacity/zone/online/heartbeat/no-active-job/quota checks | Unit matrix: each failing condition blocks offer; passing candidate eligible | 2–3d |
| 3.3 | Weighted matching score engine | Configurable weights: road ETA, heading, capacity, rating, acceptance/completion, plan priority, fairness, penalties | Score property tests; ties deterministic; subscription never bypasses hard gate | 3d |
| 3.4 | Wave dispatch + offer lifecycle | Offer creation, TTL expiry, sequential/micro-batch rules, decline/timeout, re-dispatch, cooldown, backhaul matching | Timed tests with fake clock; wave escalation; no duplicate offers; backhaul rules tested | 4–5d |
| 3.5 | Atomic accept + Redis lock + lease tokens | `SET NX PX`, DB conditional update, assignment insert, job/rider state commit, other offers cancel, lease issue/revoke | 100 concurrent accepts → 1 success; same rider 2 jobs → 1 success; duplicate retry idempotent; lease rejection | 4–5d |
| 3.6 | Dispatch concurrency test harness | Automated race simulations/load script + fixtures + CI test | Race suite runs in CI under 2 min; zero double-assignment invariant asserted | 2–3d |
| 3.7 | Dispatch ops support hooks | Manual reassign API with reason/lease revoke/audit; candidate re-dispatch controls | Admin reassign test; old lease rejected; both parties notified | 2–3d |

### Track 4 — Realtime tracking, GPS and notifications

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 4.1 | WebSocket gateway foundation | Auth handshake, rider/job rooms, Redis pubsub adapter, presence heartbeat, event envelope with `seq` | Socket auth/room isolation tests; multi-instance simulation delivers once; disconnect detection | 3–4d |
| 4.2 | Reconnect/resume buffer + SSE/polling fallback | Per-stream sequence buffer, `resume(lastSeq)`, SSE endpoint/poll fallback, client reconnect/backoff | Missed-event replay test; out-of-order packet ignored; fallback updates UI after socket kill | 3d |
| 4.3 | Rider location ingestion + adaptive throttle | `POST /rider/location`: accuracy/speed/teleport/mock checks, stale thresholds, battery fields, retention | Spoof/teleport/accuracy tests; stale presence auto-offline; sample payload tests | 3d |
| 4.4 | Map smoothing + geofenced arrival | Kalman/map snap adapter, polyline route, ≤100 m arrival geofence, arrival API/audit | Fake GPS outside geofence rejected; smoothing/route snap unit tests; map UI updates smoothly | 3–4d |
| 4.5 | Push/notification abstraction | Provider interfaces for Web Push/FCM/APNs/SMS-WhatsApp dev adapter; device token store; notification matrix/dedupe/DLQ | Matrix tests per event; invalid token pruning; duplicate/stale seq dropped client-side | 3–4d |
| 4.6 | Customer tracking page + live status stepper | Map, marker interpolation, ETA, status timeline, masked chat/call, proof view, cancel/dispute/rate hooks | Playwright: customer sees rider move/status changes and receipt; reconnect fallback works | 3–4d |
| 4.7 | Offline queue + reconnect UX | IndexedDB/SQLite queue for status/OTP/photo actions with idempotency replay | Offline action replay test; no duplicate proof/job mutation; reconnect banner | 2–3d |

### Track 5 — Rider app, onboarding and subscriptions

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 5.1 | Rider auth namespace + device sessions | `/rider/auth/otp/*`, refresh rotation, login/logout, device binding/revoke, rate limits | OTP flow tests; stolen/old refresh rejected; staff cookies inaccessible to rider | 3d |
| 5.2 | Rider profile/docs/vehicles + expiry checks | Onboarding APIs, document metadata/masking, expiry validation state, vehicle capacity/class | Doc expiry blocks online/offers; masked PII; tests | 3d |
| 5.3 | Selfie/liveness + SOS safety | Shift-start randomized selfie verification hook, SOS endpoint with live location share/alert | Selfie failure blocks shift; SOS creates alert/evidence; audit tested | 2–3d |
| 5.4 | Availability/shift + heartbeat | Go online/offline/pause state machine + location heartbeat + availability UI | State machine tests; auto-offline on stale heartbeat; online requires checklist pass | 2–3d |
| 5.5 | Subscription plan catalog + admin CRUD | Daily/weekly/monthly plan models, validation, GST, quota, priority weights, invoices schema | Plan CRUD tests; invalid duration/price rejected; admin audit | 3d |
| 5.6 | Subscription purchase/renew/grace/expire | Purchase via payment adapter, idempotent webhook renewal, grace/past_due/expired, cancel-at-period-end, invoices | Boundary/time-travel tests (IST); duplicate webhook idempotent; failed renewal grace flow | 4–5d |
| 5.7 | Dispatch/subscription gate + fair-use usage | Check active plan + zone/class + quota before offer; usage counters; in-flight completion rule | Expired plan blocks offers; active job can finish; fair-use over-limit blocked | 2–3d |
| 5.8 | Rider offer/active job flow | Offer accept/decline/expiry UI, full upfront card, active job navigation, pickup/drop OTP+photo, fail/RTO hooks | Rider E2E completes job; wrong/expired offer rejected; proof captured | 4–5d |
| 5.9 | Rider ledger, payouts, penalties, appeals | Append-only ledger, earning on completion, incentives/penalties, payout batches, CSV/reconciliation, appeal workflow | Ledger balance/reversal tests; payout reconciliation; duplicate completion no double credit | 3–4d |
| 5.10 | Rider PWA/screens + docs/notification reminders | Onboarding, plan store, dashboard, shifts, offers, jobs, earnings, documents, notifications, support screens | Mobile viewport Playwright tests; document reminder jobs; offline/PWA checks | 4–5d |

### Track 6 — Proof, asset safeguards, COD/RTO and disputes

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 6.1 | OTP service (pickup/drop/handover) | Hashed OTP, TTL, single-use, attempt limit, resend cooldown, per-channel delivery adapter | Brute-force/expiry/rate tests; OTP never logged; e2e verify flow | 2–3d |
| 6.2 | Proof of delivery pipeline | Photo/signature upload, GPS/timestamp watermark, hash, audit link, role-scoped access | Duplicate image hash detection; cross-job access denied; storage cleanup tests | 3d |
| 6.3 | Self-drive 360° inspection + e-sign | Pre/post ride photo sets, scratch/odometer/fuel/battery checks, digital sign, handover checklist | Handover blocked until inspection/sign complete; damage evidence linked to booking | 3–4d |
| 6.4 | Commercial equipment shift proof | Hour-meter start/end photos, shift log, idle/waiting timer from geofence, operator/attachment check | Hour mismatch/idle timer tests; dispute evidence bundle generated | 3–4d |
| 6.5 | COD + UPI QR + remittance | COD flag/OTP confirm, UPI QR fallback adapter, collection ledger, remittance reconciliation, variance report | COD mismatch tests; duplicate collection blocked; reconciliation report matches ledger | 3–4d |
| 6.6 | RTO / no-show / waiting timer workflows | Customer unreachable attempts log, timer, RTO state/proof/fare policy, admin override | Timer/policy tests; return OTP/proof; fare/refund calculations tested | 3d |
| 6.7 | Disputes/penalties/appeals | Evidence upload, SLA timer, resolution/refund/reserve, penalty appeal workflow | Dispute state tests; audit; role-scoped access; notifications | 3d |

### Track 7 — Admin/support ops, security, observability, quality

| ID | Chunk | Deliverables | Verification / exit checks | Est. |
|---|---|---|---|---|
| 7.1 | Admin delivery live ops console | Zone heatmap, online/idle/busy, SLA timers, stale alerts, job list/detail, manual reassign | Admin E2E ops flow; stale alert triggers; audit on reassign | 3–4d |
| 7.2 | Rider admin directory + plan/payout management | Rider view (KYC/docs/vehicles/subs/performance/penalties/devices), payout batches/reconciliation | Admin E2E; masked PII; permission tests | 3d |
| 7.3 | RBAC/tenant isolation/IDOR suite | Scope tests for public/rider/admin/seller endpoints; capability matrix | Cross-tenant/IDOR security tests all pass; no data leak | 2–3d |
| 7.4 | Fraud/spoof/abuse rules | Velocity limits, teleport/mock, device change mid-job, repeated cancel/decline, duplicate proof/photo, blacklist | Adversarial test cases; risk flags/audit; no false blocking of normal flows | 3–4d |
| 7.5 | Observability + SLO dashboards/alerts | Metrics/traces/correlation IDs, dashboards/alerts for dispatch, WS, push, outbox/DLQ, ledger, errors | Synthetic tests emit metrics; alert thresholds; runbook docs | 3–4d |
| 7.6 | Load/soak/chaos + reconciliation jobs | Synthetic load scripts, chaos tests (socket/Redis/provider restart), outbox replay, ledger/COD/payout reconciliation | Load/soak report; chaos tests recover; reconciliation mismatch = 0 on fixtures | 4–5d |
| 7.7 | Playwright multi-context + quality gate wiring | Customer+rider+admin E2E, mobile/PWA/accessibility, skeleton/overlay/errors, specs in quality gate + bundle budget | Quality gate green; new specs included; headed slow tour screenshots; no regression existing 11/11 | 4–5d |

### Track 8 — External launch gates (parallel, owner-dependent)

| ID | Chunk | Deliverables / closure evidence | Exit checks |
|---|---|---|---|
| 8.1 | Payment gateway/escrow/payouts/COD | Live keys, webhook secrets, order/payment/refund/COD remittance test, finance reconciliation, GST approval | Finance sign-off + live sandbox/production test evidence |
| 8.2 | KYC/KYB/RC/insurance/PUC provider | Provider accounts, API integration, manual fallback SLA, doc expiry webhook/recheck | End-to-end verification tests + ops SLA |
| 8.3 | Maps/routing/geocoding provider | Provider keys/quota, route matrix/ETA tests, fallback policy, cost alerts | Road-distance/ETA tests + budget approval |
| 8.4 | Push + SMS/WhatsApp DLT | FCM/APNs/Web Push VAPID credentials, DLT templates, delivery receipts/fallback tests | Real device push/OTP delivery evidence |
| 8.5 | Rider native app/background GPS | Play/App Store accounts, background location permission review, build/signing/release process (if native chosen) | Store approval + background tracking test |
| 8.6 | Legal/compliance/insurance | Goods-in-transit insurance, prohibited-items/liability terms, DPDP/data retention, rider engagement/contractor terms, GST invoicing | Legal/insurance sign-off |
| 8.7 | Production readiness | HA/DR, backup/restore rehearsal, pen-test closure, UAT sign-off, on-call runbook, rollback rehearsal | Signed launch gate checklist (`docs/MARKETPLACE-LAUNCH-GATES.md`) |

---

## 17. Recommended build order (small chunks)

1. **0.1 → 0.4** decisions/contracts/provider abstractions/migrations.
2. **1.1 → 1.9** search/geo/dynamic filters/price picker/trust suggestions/performance.
3. **2.1 → 2.9** service zones, serviceability, quote, job state, idempotent booking, customer delivery UI.
4. **3.1 → 3.7** rider models, eligibility, score, waves, atomic accept/lease, concurrency harness, ops reassign.
5. **4.1 → 4.7** WebSocket/SSE fallback, GPS/geofence/smoothing, push abstraction, tracking page, offline queue.
6. **5.1 → 5.10** rider auth/onboarding/selfie/SOS/shift, subscription plans/purchase/gate, rider job flow, ledger/payouts, rider PWA.
7. **6.1 → 6.7** OTP/proof/inspection/asset safeguards/COD/RTO/disputes.
8. **7.1 → 7.7** admin ops, security/IDOR, fraud rules, observability, load/chaos, quality gate/E2E/tour.
9. **8.1 → 8.7** external live integrations/legal/UAT/launch gates.

Each track must end with its own tests green before the next dependent track begins; no giant big-bang release.

---

## 18. Open decisions to confirm before coding

1. Multi-drop/return trip in Phase 1 or single pickup→drop only?
2. 40 km rule: road distance (recommended) vs straight-line fallback?
3. Rider engagement model: independent contractor, fleet employee, or both?
4. Revenue model: rider subscription only, commission only, or hybrid?
5. Daily plan validity: rolling 24h (recommended) vs calendar day IST?
6. Launch vehicle classes: 2W + 3W first, then tempo/truck?
7. COD allowed? If yes, cash handling/UPI QR/remittance reconciliation owner.
8. Insurance/declared value/prohibited-items/liability policy + who bears loss.
9. Cancellation/penalty/waiting/RTO fee policy by stage.
10. Launch city/zone and support operating hours.
11. Provider order: routing/maps, payment, SMS/OTP, push, KYC.
12. PWA-only first vs native Android/iOS first; background location constraints.

---

## 19. Honest external dependencies and boundaries

Cannot be made real by code alone; require accounts, credentials, infrastructure or human sign-off:

- Payment gateway / escrow / subscriptions / payouts / COD remittance: keys, webhook setup, finance/GST approval.
- KYC/KYB/RC/insurance/PUC/licence verification: third-party provider accounts + manual fallback SLA.
- Routing/geocoding/map tiles: OSRM/Google/Mapbox keys or self-hosted routing budget.
- SMS/WhatsApp OTP + push: DLT-registered templates, BSP/provider, FCM/APNs/Web Push credentials.
- Rider native app + background GPS: Play Store/App Store approval and location permission review.
- Legal/compliance: goods-in-transit insurance, prohibited-items policy, liability terms, DPDP Act, GST invoicing, rider engagement/contractor classification.
- Production readiness: Redis/Mongo HA, load/soak/chaos evidence, backup/restore rehearsal, pen-test, UAT, on-call/SLO sign-off.

Until these exist: use provider abstractions + dev/staging adapters, label estimates clearly, and never claim live payment, verified KYC, real GPS tracking, store-published apps or production compliance without provider evidence.
