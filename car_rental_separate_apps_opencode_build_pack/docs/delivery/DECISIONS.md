# Local Delivery & Rider Platform - Chunk 0.1 Decision Record

Date: 19 Dec 2026
Plan: `docs/LOCAL-DELIVERY-RIDER-PLATFORM-PLAN.md` (Section 18 - Open decisions)
Status: **Provisional pilot decisions recorded** - external/legal/finance items need owner sign-off (see sign-off table).
Scope: Answers all 12 open decisions from Section 18 so Track 0 (contracts, adapters, migrations) and Track 1.1 can start without blocking.

Conventions used below:
- "Pilot" = first release scope in Section 1.2/1.4 of the plan.
- "Configurable" = value lives in `deliveryPricingRules` / `serviceZones` / plan documents, not hardcoded in code.
- "Proposed default" = concrete starting value for the pilot that an owner may change without a code change.

---

## Summary

| # | Decision | Answer | Status | Owner |
|---|---|---|---|---|
| 1 | Multi-drop / return trip in Phase 1 | Single pickup -> single drop only. RTO kept only as an exception flow (unreachable/no-show). | Decided | Product |
| 2 | 40 km rule | Road distance strictly <= 40 km. Production fails closed if routing provider unavailable. | Decided | Product/Eng |
| 3 | Rider engagement model | Independent contractor. | Decided (provisional) | Founder/Legal |
| 4 | Revenue model | Hybrid: rider subscription plan + per-job commission, both configurable. | Decided (provisional) | Finance |
| 5 | Daily plan validity | Rolling 24h from activation (weekly 7x24h, monthly 30x24h). IST for display/invoice only. | Decided | Product/Finance |
| 6 | Launch vehicle classes | 2-wheeler + 3-wheeler first. Schema supports tempo/mini-truck from day 1. | Decided | Ops |
| 7 | COD allowed? | No COD in Phase 1 (prepaid only). Schema and hooks built now; COD/UPI QR enabled later (chunk 6.5). | Decided (provisional) | Finance/Ops |
| 8 | Insurance / declared value / liability | Declared value captured and disclosed as "insurance not yet active". High-value cap, prohibited-items list, liability wording pending legal sign-off. | OPEN - blocks production launch only | Legal/Founder |
| 9 | Cancellation / penalty / waiting / RTO fees | Proposed platform defaults below; all configurable per zone/company; rider appeal workflow applies. | Decided (proposed defaults) | Ops/Finance |
| 10 | Launch city/zone and support hours | One pilot zone (single city polygon + pincode list) seeded in admin. Provisional seed: Bengaluru Urban. Support 09:00-21:00 IST daily. | Decided (provisional) | Ops |
| 11 | Provider order | Routing/maps -> SMS/OTP (DLT) -> payment -> push -> KYC. Dev adapters first (chunk 0.3). | Decided | Eng/Founder |
| 12 | PWA first vs native | PWA first (`/rider` workspace, installable). Native later for background GPS. | Decided | Product/Eng |

---

## D1. Multi-drop / return trip in Phase 1

**Question:** Is multi-drop or a return trip part of Phase 1, or single pickup -> single drop only?

**Decision:** Phase 1 is **single pickup -> single drop within 40 km road distance**. Multi-stop/multi-drop, user-requested return trips (return-to-origin), scheduled/recurring deliveries, B2B manifests, COD, and cold-chain/insurance flows remain later chunks per plan Section 1.2.

**Exception:** RTO (return-to-origin) is still built as an **edge-case flow** (customer unreachable / no-show / refused at drop) per chunks 2.8 and 6.6. It is not a customer-selectable trip type in Phase 1.

**Rationale:** Smaller state machine and pricing surface; RTO is a safety requirement, not a product feature. `deliveryStops[]` still stores an ordered list internally so later multi-stop support is additive.

**Impact:** Chunks 2.4-2.7 model one pickup stop + one drop stop. Chunk 6.6 covers RTO only.

---

## D2. 40 km rule - road distance vs straight-line

**Question:** Is the 40 km cap road distance or straight-line fallback?

**Decision:** The cap is **strictly <= 40 km road distance** returned by the routing provider adapter.

- **Production:** if the routing provider is unavailable or errors, serviceability/booking **fails closed** with a clear retryable reason code (`ROUTING_UNAVAILABLE`). No silent straight-line promise.
- **Dev/staging:** the deterministic Haversine dev adapter is allowed and every response is labelled `approximate: true`, `source: "haversine-dev"`.
- An admin flag `allowApproximateDistance` (default `false`, company-scoped) may permit an explicitly labelled approximate estimate in non-dispatch contexts only. It never enables production dispatch.

**Rationale:** Plan Section 6.1/6.2 honesty rule; a straight-line 38 km trip can be 55 km by road.

**Impact:** Chunk 2.2 defines `RoutingProvider` + Haversine dev adapter; chunk 2.3 enforces the cap and fail-closed policy; tests cover 39.9/40.0/40.1 km boundaries and provider failure.

---

## D3. Rider engagement model

**Question:** Independent contractor, fleet employee, or both?

**Decision:** **Independent contractor** for the pilot. Riders are not employees; they accept jobs, buy their own plan, and are paid per completed job (minus platform commission). No fixed salary, shift roster or leave management in Phase 1.

**Rationale:** Matches the gig-marketplace model in the plan (Rapido/Ola/Uber/Porter style) and avoids payroll scope in Phase 1.

**Open item (owner: Founder/Legal):** contractor terms, payout/tax reporting (TDS/Form 16A as applicable) and classification review. Code does not depend on the outcome beyond wording and ledger labels.

**Impact:** Rider auth/identity is a separate namespace (`/rider/*`), linked to customer/user only for KYC and payouts (plan Section 10.1).

---

## D4. Revenue model

**Question:** Subscription only, commission only, or hybrid?

**Decision:** **Hybrid**, both configurable per company/zone via plan and pricing rules:

- Rider buys a **Daily / Weekly / Monthly plan** (price + GST). An active plan is a hard dispatch gate.
- Each completed job also generates a **platform commission** entry in the rider ledger (percentage or flat), snapshotted at quote time. Plan attributes include `commissionRate`/override so a plan can reduce commission instead of charging only an upfront fee.
- Neither is hardcoded: finance can set plan price, GST, commission rate/override, and fair-use quota.

**Rationale:** Plan Section 10.3 already lists plan pricing plus commissionRate/override; hybrid lets finance tune take-rate without code changes.

**Impact:** Chunk 5.5/5.6 plan catalog + purchase; chunk 5.9 ledger takes commission from the snapshotted rate. Sign-off: Finance.

---

## D5. Daily plan validity

**Question:** Rolling 24h from activation or calendar day (IST)?

**Decision:** **Rolling windows from the activation instant**, stored as UTC timestamps and computed as hours:

- Daily = 24 hours, Weekly = 7 x 24 hours (168h), Monthly = 30 x 24 hours (720h).
- IST is used for **display, invoice dates and renewal reminders only**; it never changes validity math.
- Dispatch gate rule (plan Section 9.3/10.3): if the plan expires mid-job, the in-flight job may complete; new offers are blocked.
- Lifecycle: `scheduled -> active -> renewal_due -> grace -> past_due -> expired`, plus `cancelled_at_period_end` and `admin_suspended`. Grace period per plan (default 0 in pilot unless finance sets one).

**Rationale:** Deterministic, timezone-safe, simple boundary tests. Avoids midnight-IST edge cases for riders who activate at 23:00.

**Impact:** Chunk 5.6 time-travel tests around 24h/168h/720h boundaries, duplicate webhook idempotency, and expiry-during-active-job.

---

## D6. Launch vehicle classes

**Question:** Which delivery classes launch first?

**Decision:** **2-wheeler (bike/scooter) and 3-wheeler (auto/cargo auto)** are enabled for the pilot zone. Tempo/mini-truck and truck/trailer are supported by the schema, pricing rules and capacity checks from day 1 but disabled by zone config until ops turns them on. JCB/crane/equipment stay rental-only inventory and are never parcel-delivery classes.

**Rationale:** Plan Section 1.3 and 18.6; lowest operational risk (no heavy-vehicle no-entry timing, no permit complexity at launch).

**Impact:** `serviceZones.vehicleClasses[]` and `deliveryPricingRules` are seeded for 2W/3W in the pilot zone; other classes can be enabled by admin without code change.

---

## D7. COD allowed in Phase 1?

**Question:** Is cash-on-delivery allowed? If yes, who owns cash handling, UPI QR fallback and remittance reconciliation?

**Decision:** **No COD in Phase 1** - all jobs are prepaid through the existing payment abstraction (Razorpay where configured, explicit dev adapter otherwise, never claimed as live without keys).

- Schema (`codCollections`), payment-mode field on jobs, COD OTP hook and UPI QR provider interface are designed now so adding COD later is additive.
- COD + UPI QR fallback + remittance reconciliation is enabled only in chunk 6.5, after an owner is assigned for cash handling/remittance.
- **Open item (owner: Finance/Ops):** assign remittance/reconciliation owner before chunk 6.5 starts.

**Rationale:** Removes cash-fraud/variance risk from the first release while keeping the door open.

**Impact:** Chunk 2.7 booking accepts prepaid by default; chunk 6.5 implements COD/UPI QR/remittance behind `DELIVERY_COD_ENABLED` (default false) so production remains prepaid until Finance/Ops assigns the remittance owner and enables the flag. UPI QR production adapter remains fail-closed (`UPI_QR_UNAVAILABLE`) until Track 8.1.

---

## D8. Insurance / declared value / prohibited-items / liability policy

**Question:** What is the policy and who bears loss?

**Status:** **OPEN - does not block Track 0-7 coding; blocks production launch (Track 8.6).**

**Decision for pilot coding:**

- At booking, customer declares item value and accepts a prohibited-items attestation. `deliveryParcels` stores `declaredValue`, `fragile`, `coldChain`, `prohibitedAttestation`.
- Quote/booking UI must show an explicit disclosure: **"Goods-in-transit insurance is not active; declared value is recorded for dispute purposes only."** No code may claim insurance coverage.
- **Proposed default cap:** max declared value INR 10,000 per parcel for 2W and INR 25,000 for 3W until insurance is signed off (configurable per zone; ops may lower, not raise, without sign-off).
- **Proposed prohibited list (placeholder):** cash/securities, jewellery, weapons/ammunition, explosives/flammables, narcotics, live animals, human remains, hazardous chemicals, illegal goods, perishables without cold-chain selection. Final list owned by Ops/Legal.
- Rider can flag oversized/prohibited/unsafe goods with photo evidence for zero-penalty cancellation and support review (chunk 2.8), regardless of final policy wording.
- Liability caps, dispute reserve/refund policy and insurance provider selection remain owner items.

**Owner:** Legal/Founder (+ Ops for the prohibited list). Must be closed before Track 8.6 sign-off.

---

## D9. Cancellation / penalty / waiting / RTO fee policy

**Question:** Fee policy by stage?

**Decision:** Codified in a configurable `cancellationPolicy` snapshot on each quote/job (so a fare cannot change after booking). **Proposed pilot defaults** (owners may change values without code):

### Customer cancellation
| Stage | Fee | Refund |
|---|---|---|
| Before rider assigned (`searching_rider`) | 0 | Full |
| After rider assigned, before `picked_up` | Flat fee = 20% of base fare (min INR 20) | Remainder; rider compensation share configurable |
| After `picked_up` | Not cancellable | Must use dispute / RTO / support flow |

### Rider cancellation after accept
- Customer is not charged; job auto re-dispatches (plan Section 2).
- Rider penalty: configurable flat amount (default INR 50) deducted via ledger reversal entry; **cooldown** blocks new offers: 15 minutes on first offence, escalating 15 min -> 60 min -> 24h within a rolling 7-day window; priority-score drop.
- Penalty and cooldown are appealable through the chunk 6.7 appeal workflow with audit; penalty is never a direct edit (reversal entries only, plan Section 10.4).
- Exception: rider cancels with photo evidence of oversized/prohibited/unsafe goods -> zero penalty, support review.

### Waiting / unreachable / RTO
- **Waiting timer:** 10 minutes free at pickup (and again at drop), then `waitingFeePerMin` (configurable per class) each started minute, capped at the RTO trigger (default 10 additional minutes).
- **Unreachable flow:** log at least 3 masked call/chat attempts (timestamped) + waiting timer expiry -> RTO or no-show state (`rtoCases`), with geo/timestamped proof.
- **RTO return fare (proposed):** base fare + pickup-stage waiting fee + return leg road km at `perKm` rate; drop-stage add-ons (fragile/cold-chain/helper) are not charged twice. Admin override allowed with audit reason.
- **No-show (customer absent at pickup):** same as RTO from pickup; minimum pickup fee applies.

**Owners:** Ops + Finance to confirm the numbers before launch; implementation uses config fields only.

---

## D10. Launch city/zone and support operating hours

**Question:** Launch city/zone and support hours?

**Decision:**

- **One pilot zone** for launch: a single city `serviceZones` record with a polygon GeoJSON boundary and an explicit pincode list, `maxRoadKm: 40`, vehicle classes `[2W, 3W]`, timezone `Asia/Kolkata`.
- **Provisional seed:** Bengaluru Urban (Karnataka) pincode set. The zone is admin data (chunk 2.1), so ops can change city/pincodes without a code change; the final city name must be confirmed by Ops before the pilot seed is published.
- **Support operating hours:** 09:00-21:00 IST, all days, for live chat/phone/support actions. Outside hours: in-app chat/ticket with next-morning SLA, SOS still raises an alert record and escalates on next shift.

**Owner:** Ops.

---

## D11. Provider order and adapter strategy

**Question:** In what order do we integrate providers?

**Decision:** Build **provider interfaces + deterministic dev adapters first (chunk 0.3)**, then wire real providers in this order:

1. **Routing / maps** (road distance + ETA; e.g. self-hosted OSRM or Google/Mapbox matrix) - unlocks serviceability (chunk 2.3) and matching score (3.3).
2. **SMS / OTP** (DLT-registered template via BSP) - unlocks rider auth OTP (5.1) and pickup/drop OTP (6.1); dev adapter uses a fixed code and is disabled whenever `NODE_ENV=production`.
3. **Payment** - reuse existing Razorpay integration for rider plan purchase and delivery booking; dev adapter labelled; no live claim without keys/webhook secret.
4. **Push** - reuse existing `web-push` service for the PWA; FCM/APNs added only with native app (D12).
5. **KYC / RC / insurance / PUC verification** - manual admin review fallback first (document upload + admin approve/reject), provider integration later.

Every adapter must: return deterministic fixtures in dev, fail closed in production when keys are missing, and label provider/approximation in responses. No silent fake success.

**Owner:** Eng / Founder.

---

## D12. PWA first vs native first

**Question:** PWA-only first or native Android/iOS first?

**Decision:** **PWA first.** The rider workspace is a separate `/rider/*` installable PWA with its own auth namespace and offline queue (IndexedDB). Documented limitations: browser background GPS is throttled/suspended when the app is backgrounded or the screen is locked; riders must keep the job screen active while en route.

- A **native app (background location foreground service / significant-change API) is a later track** and is required before claiming "reliable background tracking".
- No Play Store / App Store submission in Phase 1.
- Client must send `appVersion`, `platform: "pwa"` and GPS freshness/accuracy so dispatch and support can see stale-location risk.

**Rationale:** Plan Section 1.4/10.1; fastest path to an end-to-end pilot, no store approval dependency.

**Impact:** Chunk 4.3 adaptive GPS + presence thresholds must tolerate PWA throttling (stale flags, auto-offline after heartbeat miss, support reassign). Chunk 5.10 builds the rider PWA.

---

## Sign-off table (exit check for Chunk 0.1)

| Item | Owner | Needed before | Status |
|---|---|---|---|
| D1 scope (single pickup->drop, RTO exception) | Product | Chunk 2.5 | Recorded |
| D2 road-distance fail-closed rule | Product/Eng | Chunk 2.3 | Recorded |
| D3 contractor model + terms/tax | Founder/Legal | Chunk 5.1 / launch | Open (owner) |
| D4 subscription + commission defaults | Finance | Chunk 5.5 | Recorded (provisional) |
| D5 rolling 24h/168h/720h windows | Product/Finance | Chunk 5.6 | Recorded |
| D6 launch classes 2W + 3W | Ops | Chunk 2.1 seed | Recorded |
| D7 no COD in Phase 1; remittance owner | Finance/Ops | Chunk 6.5 | Recorded (owner open) |
| D8 insurance/liability/prohibited list | Legal/Founder/Ops | Production launch (Track 8.6) | **Open** |
| D9 fee/penalty/waiting/RTO numbers | Ops/Finance | Pilot launch | Proposed defaults recorded |
| D10 pilot zone + support hours | Ops | Chunk 2.1 seed | Provisional (Bengaluru Urban) |
| D11 provider order | Eng/Founder | Chunk 0.3 | Recorded |
| D12 PWA-first | Product/Eng | Chunk 5.10 | Recorded |

## Open items carried forward (do not block Track 0-1)

1. Legal/insurance/liability policy and final prohibited-items list (D8) - owner: Legal/Founder/Ops.
2. Contractor agreement/tax reporting (D3) - owner: Founder/Legal.
3. Remittance/reconciliation owner for future COD (D7) - owner: Finance/Ops.
4. Final pilot city confirmation and seed pincode list (D10) - owner: Ops.
5. External provider accounts/keys: routing/maps, DLT SMS, payment webhook secrets, push (Track 8.1-8.4) - owner: Founder.

## Consequences for implementation

- No hardcoded fees, durations, city or class lists: everything above lives in `serviceZones`, `deliveryPricingRules`, rider plan documents, and policy snapshots on the quote/job.
- Quotes snapshot the cancellation schedule + commission + waiting/RTO rules at quote time; later admin changes never mutate an existing job (plan Section 6.2).
- Booking/quote responses must include `approximate`/`source` labels for distance and an explicit insurance disclosure string until D8 closes.
- Rider plan validity math uses UTC timestamps + hour durations; IST only for display/invoice.
- Production adapters fail closed on missing provider keys; dev adapters are explicit and never used in production.
