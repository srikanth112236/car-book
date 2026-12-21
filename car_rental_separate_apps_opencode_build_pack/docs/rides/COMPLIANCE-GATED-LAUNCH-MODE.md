# Local Rides - Compliance-Gated Launch Mode & Approved Manual Batch Payout (Phase 5.6)

Date: 21 Dec 2026
Status: **COMPLETE (per-zone launch config/gating, approval-ref evidence, manual batch payout path via the existing rider payout adapter, admin ops page + tests + docs).** Real Razorpay Route staging/live E2E, credentials/activation, automated provider/bank statement ingestion and external finance/CA/GST/escrow/legal/DPDP sign-offs remain OPEN; no settlement/cash flag is enabled by code alone and dev adapters never move money.

## Scope delivered

- Per-zone `launchConfig` on the existing `ridezones` collection (no new index on `ridezones`) with pure validation/normalization in `car-rental-backend/src/rides/finance/ride-launch-gating.rules.ts`:
  - `launchMode`: `disabled | prepaid_direct | route_split | route_split_instant` (default `disabled`).
  - `cashAndPersonalQrEnabled`: boolean (default `false`); when false/omitted, `cash` (cash or rider personal QR) is blocked in the zone even if global cash flags/refs are set.
  - `settlementFeatures`: `{ splitSettlement, instantPayout, manualBatchPayout }` booleans (all default `false`).
  - `approvals`: optional evidence reference strings (max 160 chars each; never fabricated) — `routePaApprovalRef`, `financeSignoffRef`, `legalApprovalRef`, `gstApprovalRef`, `reconRef`, `escrowPolicyRef`, `refundPolicyRef`, `legalAggregatorApprovalRef`, `cashPilotApprovalRef`.
  - `notes` optional (max 500 chars); unknown keys/types rejected 400 `RIDE_LAUNCH_CONFIG_INVALID` (local error only; global 33 error codes unchanged).
  - Stored config is snapshotted into `ride.dispatch.zoneSnapshot.launchConfig` at ride creation so in-flight rides keep the launch gate they were created under. Missing config is legacy-permissive outside production (dev adapters non-live) and fail-closed in production (`ZONE_LAUNCH_CONFIG_MISSING`); an explicit config is enforced in every environment.
- Enforcement points:
  - Quotes (`RideQuotesService.createQuote`) and ride creation (`resolveRideCreateContext`): payment mode blocked by zone launch gate -> 422 `RIDE_PAYMENT_MODE_NOT_ALLOWED` with `reasonCode`/`blockers`.
  - Payment mode availability (`ride-payment-ux.rules.ts`, returned in `RidePaymentStatusDto.paymentModeAvailability`): disabled zone modes include the zone launch blocker reason (e.g. `ZONE_CASH_PERSONAL_QR_DISABLED`, `ZONE_LAUNCH_CONFIG_MISSING`).
  - Payment mode selection, customer payment order, company dynamic QR creation and cash collection (`RidePaymentService`): after the existing global settlement gate, the zone launch gate fails closed with 503 `RIDE_SETTLEMENT_NOT_CONFIGURED` and the first blocker/reason list.
  - Split settlement capture/release (`assertRideTransferSettlementGate` + `RideSettlementTransferService`): production requires route_split* + split flag + Route ref, then the zone `splitSettlement` feature gate (+ Route/PA + finance refs). Blocked transfers are still persisted `on_hold` with `releaseBlockedReason` for ops exceptions and never call the provider.
  - Accelerated `same_day`/`instant` payouts (`ride-payout-policy.rules.ts`, settlement capture/release and payment-mode speed selection): zone readiness blockers are appended to availability/quote blockers; zone must be `route_split_instant` with `instantPayout` + `splitSettlement` features and Route/PA + finance refs.
  - Manual batch payout: always requires explicit per-zone `manualBatchPayout=true` + zone `legalApprovalRef` + zone `financeSignoffRef` AND global env `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF` + `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF` in every environment (no legacy fallback; blockers `ZONE_LAUNCH_CONFIG_MISSING`, `ZONE_LAUNCH_DISABLED`, `ZONE_MANUAL_PAYOUT_DISABLED`, `ZONE_LEGAL_APPROVAL_REF_REQUIRED`, `ZONE_FINANCE_SIGNOFF_REF_REQUIRED`, `MANUAL_PAYOUT_LEGAL_APPROVAL_REF_REQUIRED`, `MANUAL_PAYOUT_FINANCE_APPROVAL_REF_REQUIRED`).
- Manual batch payout path `RideManualPayoutService` (`src/rides/finance/ride-manual-payout.service.ts`) reusing the existing delivery adapter `src/delivery/finance/rider-payout.adapter.ts` (`resolveRiderPayoutAdapter`: dev no-op outside production; production requires live HTTP config and fails closed):
  - Admin supplies `{ zoneId, method: 'bank'|'upi', riderIds[1..200], notes? }`; amounts are always derived server-side from each rider's ledger `payablePaise` (zero-payable riders are skipped; none payable -> 422 `RIDE_MANUAL_PAYOUT_INVALID` reason `NO_PAYABLE_BALANCE`).
  - Each rider's decrypted destination is resolved only through the fail-closed linked-account readiness gate (`RideLinkedAccountService.resolveProviderPayoutDestination`: verified KYC + live non-dev account + configured live provider; method must match the batch method). Raw bank/UPI details are sent only to the outbound provider adapter call and are never stored, logged, audited or returned (masked destination only).
  - Provider call happens before persistence/ledger writes; provider failure maps to 503 `RIDE_PAYOUT_PROVIDER_UNAVAILABLE` with zero batch/ledger mutation. On success one `settlement_manual_payout_batches` row is persisted (embedded items + approval refs snapshot) and one append-only `payout` ledger debit per item (`referenceType: 'payout'`, `referenceId: batchId`, amount `-amountPaise`) is posted; ledger failures are recorded on item/batch for ops follow-up rather than lost.
  - Deterministic batch id `rmp_<24hex>` derived from company/zone/method/sorted riders/idempotency key; identical replay returns the existing batch, same key with a different payload -> 409 `IDEMPOTENCY_KEY_REUSED`. Audited `rides.manual_payout.batch_created`.
- New collection/schema `settlement_manual_payout_batches` (`src/rides/finance/schemas/ride-manual-payout-batch.schema.ts`, 4 indexes: unique `batchId`, unique `idempotencyKey`, `(companyId, status, createdAt)`, `(companyId, zoneId, createdAt)`). Manifest now **20 collections / 87 indexes / 107 migration ops** (rollback ops auto-generated).
- Routes added to `RideSettlementAdminController` (all `rides.settlements.manage` + `RIDES_ENABLED`, tenant-scoped); contract now **65 routes / 57 paths / 81 schemas / 33 global error codes**; `docs/rides/openapi-rides.json` regenerated:
  - `GET /api/v1/admin/rides/settlements/launch-gates` -> `RideLaunchGateDto[]` (read-only per-zone readiness/config/blockers)
  - `GET /api/v1/admin/rides/settlements/manual-payout-batches` -> `RideManualPayoutBatchDto[]`
  - `POST /api/v1/admin/rides/settlements/manual-payout-batches` (Idempotency-Key required, 201) -> `RideManualPayoutBatchDto`
- Zone API additive DTO fields: `RideZoneDto.launchConfig?`, `RideZoneUpsertDto.launchConfig?` (validated/normalized server-side; audited via the existing `rides.zone.create`/`rides.zone.update` audit entries which include launch mode/cash flag/features). New DTOs: `RideLaunchGateDto`, `RideManualPayoutBatchCreateDto`, `RideManualPayoutBatchItemDto`, `RideManualPayoutBatchDto`.
- Admin ops page `car-rental-frontend/src/features/rides-admin/pages/RidesLaunchPage.tsx` + API helper `rides-launch.api.ts`, routed at `/admin/rides/launch` (permission `rides.settlements.manage`, nav "Rides launch gates"): per-zone launch mode/cash+QR/split/instant/manual feature status, approval-ref presence, blockers table; manual batch payout form (zone, method, rider ids, notes) with idempotency key and raw-destination-free batch list.

## Launch gate rules summary

| Gate | Requires |
|---|---|
| `online` | launchMode != disabled + `financeSignoffRef` (+ `routePaApprovalRef` for route_split*) |
| `company_qr` | route_split/route_split_instant + `splitSettlement=true` + finance + Route/PA refs |
| `cash` (cash/personal QR) | `cashAndPersonalQrEnabled=true` + finance + (route_split* with Route/PA ref OR `cashPilotApprovalRef`) |
| `splitSettlement` | route_split/route_split_instant + feature true + finance + Route/PA refs |
| `instantPayout` | route_split_instant + instant feature + split feature + finance + Route/PA refs |
| `manualBatchPayout` | any enabled launchMode + feature true + zone finance + zone legal refs + global env legal/finance refs |

`disabled` launch mode blocks every payment mode/settlement feature; production with no stored `launchConfig` fails closed with `ZONE_LAUNCH_CONFIG_MISSING`.

## Env additions (document; not auto-enabled)

- `RIDES_MANUAL_PAYOUT_LEGAL_APPROVAL_REF`
- `RIDES_MANUAL_PAYOUT_FINANCE_APPROVAL_REF`

Existing env refs/flags (`RIDES_CASH_MODE_ENABLED`, `RIDES_SPLIT_SETTLEMENT_ENABLED`, `RIDES_INSTANT_PAYOUT_ENABLED`, `RIDES_SETTLEMENT_MODE`, `RIDES_ROUTE_ELIGIBILITY_REF`, `RIDES_FINANCE_SIGNOFF_REF`, `RIDES_CASH_PILOT_APPROVAL_REF`, payout provider keys, `DELIVERY_PAYOUT_PROVIDER`/`DELIVERY_PAYOUT_BASE_URL`/`DELIVERY_PAYOUT_API_KEY` for the existing adapter) still apply as defense-in-depth.

## Tests

- `src/rides/finance/ride-launch-gating.rules.spec.ts` (7 tests): config normalization/validation, production fail-closed vs non-prod legacy, per-zone cash/QR/split/instant/manual gates + blockers, ride snapshot resolution + payout-speed zone blockers, manual payout approval evidence (zone + env refs), manual request normalization + deterministic batch ids.
- `src/rides/finance/ride-manual-payout.service.spec.ts` (4 tests): approved manual batch with existing dev adapter + ledger `payout` debits + audit + raw destination redaction + idempotent replay + reused key conflict; fail-closed without each zone/env approval/flag with zero writes; zero-payable skip/nothing-due/method mismatch/production provider failure with zero state; tenant isolation + launch-gate readiness listing.
- Extended `ride-settlement-transfer.service.spec.ts` (zone split/instant/prod-missing-config blocking), `ride-linked-account.service.spec.ts` (gated decrypted destination), and production payment/quote/QR/sandbox fixtures updated to carry approved zone launch config.
- Contract/manifest/schema/DTO-registry/controller-wiring/OpenAPI regenerated (65 routes / 57 paths / 81 schemas); backend rides **82 suites / 483 tests** green.
- Frontend `rides-launch.api.test.ts` (3 tests) + existing rides-admin API specs (total 3 files / 10 tests) and frontend `tsc --noEmit` clean.

## Remaining open items

- Real Razorpay Route staging/live E2E, credentials/activation, provider instant/same-day enablement and automated real provider-report/bank-statement ingestion remain OPEN.
- External finance/CA/GST/TDS, escrow/refund policy, legal aggregator/permit, insurance and DPDP sign-offs remain OPEN; controlled production finance refs registry/capture/export workflow (`PRODUCTION-FINANCE-REFS-WORKFLOW.md`) can validate and export real refs once supplied. Keep zone `launchConfig` disabled/partial until those refs are recorded. The manual batch payout path is intentionally never enabled by default and must only be used under recorded legal/finance approval (pilot/tenant-owned fleet exception).
- Load test at 10x projected peak and p95 webhook processing lag target remain OPEN.
