# Local Rides - Admin/Ops Console (Phase 7.3)

Date: 21 Dec 2026

Status: **Phase 7.3 complete** - admin/ops console for Local Rides: live rides list with SLA monitoring and stale-GPS flags, honest server-coordinate map preview, manual reassign and ops cancel with audit reason + `Idempotency-Key`, fare/ledger detail with append-only ledger entries, rider dues/cap override + ledger adjustment panel, settlement exceptions dashboard, and zone/rate-card/pass configuration screens.

## 1. Routes and navigation

Admin routes are lazy-loaded under `/admin` with `RequirePermission` and sidebar entries in `src/app/nav.ts`:

| Route | Page | Permission |
|---|---|---|
| `/admin/rides/ops` | `RidesLiveOpsPage` (upgraded) | `rides.ops.manage` (+ rider compliance panel calls need `rides.compliance.manage` server-side) |
| `/admin/rides/settlements` | `RidesSettlementsPage` (enhanced) | `rides.settlements.manage` |
| `/admin/rides/launch` | `RidesLaunchPage` (existing) | `rides.settlements.manage` |
| `/admin/rides/zones` | `RidesZonesPage` (new) | `rides.zones.manage` |
| `/admin/rides/rate-cards` | `RidesRateCardsPage` (new) | `rides.ratecards.manage` |
| `/admin/rides/pass` | `RidesPassConfigPage` (new) | `rides.settlements.manage` |

## 2. Live ops console (`/admin/rides/ops`)

- **Live list + SLA**: counts cards (active/searching/waiting/open offers/stale GPS/SLA breached), active rides table with status, SLA badge, class, driver, pickup-drop, waiting timer. SLA is an ops monitoring target derived only from server `statusSince` (`RIDE_OPS_SLA_TARGET_SECONDS`: searching 180s, driver_assigned 180s, en_route_pickup 900s, arrived_pickup 300s, in_progress 3600s, arrived_drop 300s, payment_pending 600s). State is `ok` / `warn` (last 25% of target) / `breach` (over target) / `unknown` (missing/invalid timestamp); it is explicitly labelled a monitoring target, not a customer promise.
- **Stale GPS**: driver rows show a stale badge when `staleLocationRiderIds` includes the rider, and the stale drivers card lists ids from the server stale/mock/heartbeat-age threshold. No stale GPS coordinate is invented.
- **Map preview (`RidesLiveMapPreview`)**: schematic SVG projection of server `pickup`/`drop` coordinates for active rides only, with a coordinate list and bounds note. Explicit copy states there is no live driver GPS feed connected and no driver marker is drawn; empty/unavailable coordinates render an honest empty state.
- **Ride detail**: status/fare/payment summary, fare snapshot breakdown (base, distance, time, night, waiting, pickup compensation, extra stop, subtotal, platform fee, tax, toll/pass-through, total), commission base, amounts due/paid, payment mode/status, pass/waived flags, rate card id/version, cancellation/refund snapshots, settlement transfer summary when present, timeline, offers history, assignment history (no raw lease tokens), and **ledger entries** (`RideDetailDto.ledgerEntries`) with signed paise amounts, balance-after when provided, description/reference and timestamp.
- **Manual reassign**: existing form retained (optional target rider id = direct reassign, empty = return to dispatch queue), reason 2-200 chars, optional note <=500; POST `/admin/rides/:id/reassign` with `Idempotency-Key`; reloads live + detail and shows audit-reason notice.
- **Manual ops cancel**: reason-code select (`driver_no_show`, `driver_unresponsive`, `ops_manual_cancel`, `customer_request`, `safety_issue`, `other`) + optional note <=500, client validation, POST `/admin/rides/:id/cancel` with `Idempotency-Key`; reloads live + detail and displays server fee/refund/driver-penalty snapshot in notice. Backend policy engine/audit/reversal snapshot remain authoritative.
- **Rider dues/caps/compliance panel (`RiderCompliancePanel`)**:
  - Loads `GET /admin/rides/riders/:riderId/compliance` and `GET /admin/rides/riders/:riderId/linked-account` (masked destination/readiness); pre-fills the selected ride's driver id.
  - Shows effective/rolling policy, online share/window, dues/payable, existing slab/online-only overrides, dues cap override, cooldown, last reason and linked-account state.
  - Audited override form (reason 5-500 chars, `Idempotency-Key`): `slabOverrideRateBps`, `onlineOnlyOverride`, `clearOverrides`, `duesCaps` (`softPaise`/`hardPaise` entered in rupees, exact paise conversion), `clearDuesCaps`, `cooldownUntil` ISO, `clearCooldown`. Client validation matches backend constraints (conflicts, non-negative safe integers, soft<=hard, slab requires ONLINE_ONLY).
  - Append-only ledger adjustment form (`incentive|penalty|adjustment`, signed rupees -> integer paise, reason 5-500, optional reference id <=120) via `POST /admin/rides/riders/:riderId/ledger-adjustments` with `Idempotency-Key`; shows posted entry and refreshes dues/payable.
- API client additions: `rides-ops.api.ts` `cancel` + `RideCancelInput` + typed `RideOpsLedgerEntry`/detail extras; new `rides-compliance.api.ts` (`getCompliance`, `updateCompliance`, `adjustLedger`, `getLinkedAccount`, validators, idempotency key).

## 3. Settlement exceptions dashboard (`/admin/rides/settlements`)

Existing daily reconciliation page (IST date selector, matched/variance summary cards, variance table, daily exception queue, line rows, CSV export, provider-report/bank-credit JSON imports) is enhanced with:

- **Open transfer exceptions** card from `GET /admin/rides/settlements/exceptions` (`severity`, `type`, transfer/ride, expected/actual paise, message), and
- **Recent settlement transfers** card from `GET /admin/rides/settlements` (status, mode/payout speed, rider transfer/net payout/payout fee/dues offset, provider reference; no raw payment identifiers).

API client `rides-settlements.api.ts` adds `transfers(query)` and `transferExceptions()` (query string builder supports status/riderId/from/to/page/limit).

## 4. Configuration screens

### Zones (`/admin/rides/zones`)
List configured zones and create/update through audited admin zone CRUD (`GET/POST /admin/rides/zones`, `PATCH /admin/rides/zones/:id`) with `Idempotency-Key`. Form fields: name, city, tier, pincodes (comma/space parsed, validated 6-digit Indian PINs), enabled vehicle classes, payment methods, optional max road km, fallback distance permission, active flag, optional launch config JSON object (validated locally; omitted leaves existing launch config unchanged on PATCH). Active overlapping zones remain rejected server-side.

### Rate cards (`/admin/rides/rate-cards`)
List versioned rate cards (scope zone/tier, class, base/included km/per km/min fare, time/waiting, pickup compensation, platform fee/tax/night multiplier, active). Create new card or next version via `POST /admin/rides/rate-cards` (with current `rateCardId` = next version) using rupee inputs converted exactly to integer paise. Toggle lifecycle active/inactive via `PATCH /admin/rides/rate-cards/:id?version=` sending only `{active}` with `Idempotency-Key`; pricing remains immutable (price changes create a new version).

### Pass config (`/admin/rides/pass`)
Read-only environment-managed WheelHouse Pass plan config from `GET /admin/rides/pass/config`: effective resolved plan values (`RIDE_PASS_*` env overrides clamped to locked defaults/bounds), feature flag state (`RIDES_PASS_ENABLED`, `RIDES_ENABLED`), default-vs-effective table, env-key mapping, safe clamp bounds, and disclosure. No admin write path exists in v1: changing plan values requires an environment update + restart/redeploy; existing pass snapshots retain locked plan values.

## 5. Backend changes (P7.3)

- **Ride detail ledger entries** (`src/rides/rides/ride-ops.service.ts`): optional `MobilityLedgerService` injected as last constructor arg; `getRideDetail` calls `listRideEntries(companyId, rideId)` and maps entries through `toRiderLedgerEntryDto`. Ledger read failure remains additive (`ledgerEntries: []`) without failing ride detail. No DTO shape change (`RideDetailDto.ledgerEntries` already existed).
- **Dues cap override** (`src/rides/contracts/rider-ride.dto.ts`, `src/rides/compliance/ride-compliance.service.ts`): `RiderComplianceUpdateDto` adds `duesCaps` (`{softPaise?, hardPaise?}`) and `clearDuesCaps?`. Service validates/rejects conflicts/unknown keys/negative/floats/soft>hard with 400 before state change; stores normalized override in `duesCaps` (or `$unset` on clear); audit `rides.compliance.updated` before/after includes `duesCaps` and `clearedDuesCaps`. Existing shared compliance gate already consumes the state override for cash eligibility/caps.
- **Admin pass config endpoint** (`src/rides/pass/ride-pass.admin.controller.ts`, `RidePassModule`, `RidePassAdminConfigDto` in `admin-ride.dto.ts`, route manifest, RBAC matrix): `GET /api/v1/admin/rides/pass/config` under `rides.settlements.manage` + `RIDES_ENABLED`, returning resolved plan config/defaults/env keys/bounds/flags and disclosure. Contract now **84 routes / 73 paths / 104 schemas / 33 global error codes**; manifest unchanged **24 collections / 98 indexes / 122 migration ops** (no new collection); `docs/rides/openapi-rides.json` regenerated; `ride-contracts.spec.ts` count updated to 84 and wiring test covers the new controller.

## 6. Tests and verification

- Backend targeted + full rides suite: `npx jest --runInBand "src/rides"` -> **99 suites / 578 tests passed** (adds ride-detail ledger entry mapping/fallback test + compliance dues cap override set/partial/clear/validation/gate test + pass admin wiring assertions). `npx tsc --noEmit` clean; `npx eslint "src/rides/**/*.ts" --quiet` clean; backend build green.
- Frontend unit: new `rides-admin-view.test.ts` (5), `rides-compliance.api.test.ts` (2), `rides-config.api.test.ts` (2) + extended `rides-ops.api.test.ts` and `rides-settlements.api.test.ts` -> all rides-admin tests **6 files / 19 tests passed**; full frontend `npm test` **64 files / 309 tests passed**; `npx tsc --noEmit` clean; ESLint on new/modified files 0 errors.
- Playwright: new `e2e/ui-rides-admin.spec.ts` -> **3 passed** (desktop Chrome, mocked admin API): live ops SLA/stale GPS/map/fare/ledger/reassign/cancel/rider dues+caps+ledger adjustment; settlement dashboard daily+transfer exceptions+transfers; zone/rate-card/pass config screens including rupee->paise payloads, lifecycle toggle and env-managed pass config. Existing `e2e/ui-rides-rider.spec.ts` (3) remains green.
- `npm run build` green; entry and bundle budget note: see roadmap P7.3 status paragraph (total JS remains over the already-red concurrent-delivery baseline; budget not raised).

## 7. OPEN / notes

- No live driver GPS feed exists in the backend read model: map preview is an honest schematic of server pickup/drop coordinates only; real live driver markers require a future provider/GPS feed. SLA targets are client-side ops monitoring constants derived from server `statusSince`, not a contractual SLA.
- Pass plan config is environment-managed read-only in v1 (no persisted admin override/mutation path).
- Live Razorpay/Route/webhook/provider staging E2E, real GPS/device attestation, server-side ride push dispatch/native push and external finance/CA/GST/TDS/escrow/legal/insurance/DPDP sign-offs remain OPEN. P7.4 offline queue / realtime reconnect / push deep links (`docs/rides/OFFLINE-RECONNECT-AND-PUSH.md`) and P7.5 customer/rider accessibility/responsive/copy review (`docs/rides/ACCESSIBILITY-RESPONSIVE-AND-COPY.md`) are complete; admin/ops console page-level accessibility audit was not repeated in P7.5.
