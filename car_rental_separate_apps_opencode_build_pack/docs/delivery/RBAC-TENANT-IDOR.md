# Delivery RBAC, Tenant Isolation & IDOR Security Suite (Chunk 7.3)

Date: 20 Dec 2026
Status: **Track 7 / Chunk 7.3 complete - manifest-wide route auth/permission metadata audit, published principal/scope capability matrix, seller delivery jobs endpoint implemented with workspace/seller isolation, and cross-tenant/IDOR/no-leak security suite green**

Sources of truth:
- Capability matrix + ownership rules: `car-rental-backend/src/delivery/security/delivery-rbac.matrix.ts`
- Consolidated security suite: `car-rental-backend/src/delivery/security/delivery-rbac-idor.spec.ts`
- Seller delivery jobs endpoint: `car-rental-backend/src/delivery/seller/delivery-seller.service.ts`, `delivery-seller.controller.ts`, `delivery-seller.module.ts` (registered in `AppModule`), tests `delivery-seller.spec.ts`
- Existing domain IDOR/tenant tests: `riders/rider-admin.spec.ts`, `riders/rider-profile.spec.ts`, `proof/delivery-proof.spec.ts`, `cod/delivery-cod.spec.ts`, `disputes/delivery-disputes.spec.ts`, `policy/delivery-rto.spec.ts`, `otp/handover-otp.spec.ts`, `finance/rider-finance.spec.ts`, `dispatch/delivery-dispatch-ops.spec.ts`, `tracking/delivery-tracking.spec.ts`, `admin/delivery-admin.spec.ts`, `booking/delivery-booking.spec.ts`
- Frontend route/nav guard tests: `car-rental-frontend/src/features/delivery-admin/api/delivery-riders-admin.api.test.ts`

---

## 1. Capability matrix

Principals are identity namespace + workspace/permission scopes. Route scope is derived from manifest `auth` + `tag`/path (`routeScope()`), and `canAccessDeliveryScope()`/`expectedPermissionForRoute()` are shared by the security tests.

| Principal | Public delivery/geo | Rider-own (`/api/v1/rider/*`) | Admin (`/admin/delivery`, `/admin/riders`, `/admin/rider-*`) | Seller (`/seller/delivery/*`) | Webhook (HMAC) | Cross-tenant/cross-owner access |
|---|---|---|---|---|---|---|
| `anonymous` | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `customerWithTrackingToken` | ✅ (valid job-scoped tracking token only) | ❌ | ❌ | ❌ | ❌ | ❌ |
| `riderA` (`comp_a`, `rider_a`) | ✅ | ✅ own jobs/docs/earnings only | ❌ | ❌ | ❌ | ❌ |
| `riderB` (`comp_a`, `rider_b`) | ✅ | ✅ own records only; never `rider_a` IDs | ❌ | ❌ | ❌ | ❌ |
| `tenantAdminA` (`comp_a`, `settings.manage`/wildcard) | ✅ | ❌ | ✅ `comp_a` rows only | ✅ tenant-owned seller only | ❌ | ❌ |
| `tenantStaffNoOpsA` (`comp_a`, no `settings.manage`) | ✅ | ❌ | ❌ | ❌ | ❌ | ❌ |
| `tenantAdminB` (`comp_b`) | ✅ | ❌ | ✅ `comp_b` rows only; cannot read/mutate `comp_a` even with same IDs | ✅ `comp_b` seller only | ❌ | ❌ |
| `vendorA` (`comp_a`, seller `SEL-A`) | ✅ | ❌ | ❌ | ✅ own seller/tenant-scoped jobs only | ❌ | ❌ |
| `vendorB` (`comp_a`, seller `SEL-B`) | ✅ | ❌ | ❌ | ✅ own seller jobs only; sibling `SEL-A` blocked | ❌ | ❌ |
| `webhookSigner` | ❌ | ❌ | ❌ | ❌ | ✅ HMAC signature + timestamp + replay protection | ❌ |

Ownership rules (`DELIVERY_RESOURCE_OWNERSHIP`):
- Admin/tenant scope key: `companyId` from the authenticated staff workspace.
- Rider scope: `(companyId, riderId)` from the rider-namespace JWT; never taken from path/body for rider-owned reads.
- Seller scope: `(ownerCompanyId, sellerId)` resolved inside the active workspace; vendor-role users must be bound via `vendorUserIds` within the same workspace (`ownerCompanyId` or `tenantId` matches `user.companyId`).
- Public tracking: signed `jobId` + `companyId` token payload + stored SHA-256 token hash + expiry + revocation check.

## 2. Manifest route security inventory

The consolidated suite imports all 36 delivery controllers (including `DeliveryGeoController` and the new `DeliverySellerController`) and reflects Nest route/method/guard/permission metadata.

- **Manifest routes:** 118 total — **111 implemented and audited**, **7 explicitly documented later-scope gaps** (asserted exactly, so new accidental omissions fail the suite):
  1. `POST /api/v1/public/marketplace/delivery/bookings/{id}/cancel`
  2. `POST /api/v1/public/marketplace/delivery/bookings/{id}/proof/verify`
  3. `POST /api/v1/public/marketplace/delivery/bookings/{id}/rate`
  4. `GET /api/v1/rider/jobs/{id}/chat`
  5. `POST /api/v1/rider/jobs/{id}/chat`
  6. `POST /api/v1/rider/jobs/{id}/call-session`
  7. `POST /webhook/delivery/kyc`
- **Additional implemented public utility routes (outside delivery manifest):** 3 `/api/v1/public/marketplace/geo/pincodes/*` routes, asserted public/no-guard/no-staff-permission.
- **Route auth invariants enforced for every implemented manifest route:**
  - `auth: 'public'` → `@Public()` metadata present, no `RiderBearerGuard`, no staff permission metadata.
  - `auth: 'riderBearer'` → `@Public()` metadata present (bypasses global staff `JwtAuthGuard`) **and** `RiderBearerGuard` attached; no staff permission metadata.
  - `auth: 'bearerAuth'`, tag `delivery-admin`/path `/api/v1/admin/` → not public, no rider guard, `settings.manage` permission metadata required.
  - `auth: 'bearerAuth'`, tag `delivery-seller`/path `/api/v1/seller/` → not public, no rider guard, `marketplace.listings.view` permission metadata required.
  - `auth: 'webhookSignature'` → `@Public()` metadata present (HMAC verified in service), no rider guard, no staff permission metadata.

## 3. Seller delivery jobs (`GET /api/v1/seller/delivery/jobs`)

Previously manifest-declared but unimplemented; now implemented in `src/delivery/seller/`:

- Staff bearer JWT (global `JwtAuthGuard`) + `@RequirePermissions('marketplace.listings.view')` + `DeliveryContractHeadersInterceptor`.
- `DeliverySellerService.resolveSeller`:
  - Requires a workspace `companyId`.
  - Vendor roles (`VENDOR_ADMIN`, `VENDOR_STAFF`) and bound users require `vendorUserIds` containing `user.sub` **and** seller workspace (`ownerCompanyId` or `tenantId`) matching `user.companyId`.
  - Non-vendor workspace users may resolve the seller owned by/tenant-linked to their own workspace.
  - No bound/workspace seller → 403 `SELLER_ACCESS_DENIED`; wrong workspace token for a vendor binding fails closed.
- Job scope:
  - Always filters `companyId = seller.ownerCompanyId` (a same `sellerId` in another tenant is not visible).
  - Tenant-type seller sees jobs with its `sellerId` plus unassigned tenant-owned jobs (`sellerId` absent/null/empty).
  - Sub-vendor / independent seller sees only jobs explicitly matching its `sellerId` (no sibling/tenant bulk leakage).
  - Supports `status`, `zoneId`, `q`, `from`/`to`, `page`/`limit` from `AdminListQueryDto`; returns `DeliveryJobSummaryDto[]` (no phone/address/contact PII or lease tokens).

## 4. Runtime cross-tenant/IDOR & no-leak checks

Consolidated `delivery-rbac-idor.spec.ts` (5 tests):
- Manifest inventory exactly matches implemented controllers + documented gaps; every implemented route's auth/guard/permission metadata matches the matrix; extra public geo routes are safe.
- Capability matrix contains explicit allow/deny rows for every scope; verifies distinct tenant/rider/seller ownership keys and `crossTenantAccess: false` for all principals; every manifest route maps to the expected scope.
- Token namespace isolation: `RiderBearerGuard` rejects missing and staff tokens and accepts rider JWT (sets principal); `JwtAuthGuard` rejects rider-namespace tokens on staff routes with 403 and missing tokens with 401.
- Public tracking: tenant-filtered lookup rejects a token for same jobId in another tenant (`404`), rejects tampered signature, rejects revoked token and rotated hash; response exposes only masked rider phone/vehicle number/area labels and never raw customer phone, rider phone, lease token, street address or tracking secret; error/lookup calls never include raw token.
- Seller scope + tenant isolation verified in `delivery-seller.spec.ts` (4 tests): tenant seller, sub-vendor sibling isolation, independent seller company boundary, wrong-workspace/unbound denies, filter/pagination, controller permission + manifest route.

Domain suites retained and green include cross-tenant/IDOR/no-leak cases for rider admin list/detail/KYC/suspend, rider profile/docs/vehicles, proof media uploads/reads, COD/UPI QR public confirm, disputes/evidence/SLA/penalty, RTO/waiting timer/return OTP, rider finance ledger/payouts/penalties, dispatch ops jobs/reassign/redispatch/live board, tracking tokens/SSE, admin zones/pricing/slots and booking/lookup/idempotency.

## 5. Schema / contract / env changes

- No schema, manifest or env changes: **37 collections / 106 indexes / 143 ops** (rollback OK); OpenAPI **118 routes / 103 paths / 138 schemas** (seller route was already in manifest; controller implementation only); frontend delivery types regenerated unchanged counts.
- Frontend unchanged in this chunk (existing admin route permissions + tests remain green).

## 6. Verification

| Check | Result |
|---|---|
| `npx jest --runInBand src/delivery/security/delivery-rbac-idor.spec.ts src/delivery/seller/delivery-seller.spec.ts` | **2 suites / 9 tests passed** (security 5, seller 4) |
| Full `npx jest --runInBand delivery` | **48 suites / 480 tests passed** |
| `npm run build` / `npx tsc --noEmit` | exit 0 |
| `npx eslint --quiet` on new/modified backend files | clean |
| `npm run openapi:delivery:check` | exit 0 — 118 routes / 103 paths / 138 schemas, lint 84 required routes OK, frontend types regenerated |
| `node scripts/delivery-migrations.js plan` / `rollback-check` | 37 collections / 106 indexes / 143 ops, rollback OK |
| Frontend `npx vitest run` / `npx tsc --noEmit` | **48 files / 223 tests passed**, tsc exit 0 |
| `quality-gate.mjs static` | **3/3 gates green** |

## 7. Known gaps / follow-ups

- The 7 unimplemented manifest routes remain explicit later-scope gaps (public cancel/proof-verify/rate, rider chat/call, KYC webhook) and are excluded from auth metadata checks only by the exact allow-list; implementing any requires removing it from `KNOWN_UNIMPLEMENTED_ROUTES` and adding security/functional tests.
  - **Update (Chunk 6.8):** public cancel/proof-verify/rate are now implemented (`DeliveryPublicActionsController`, reflected in the security suite) leaving exactly **3 known later-scope gaps**: `GET /rider/jobs/{id}/chat`, `POST /rider/jobs/{id}/chat`, `POST /rider/jobs/{id}/call-session`. 120 of 123 manifest routes are implemented/audited; see `docs/delivery/PUBLIC-CUSTOMER-ACTIONS.md`.
- **Update (20 Dec 2026 gap closure):** the final 3 rider masked chat/call routes are now implemented (`RiderJobFlowController` + `RiderCommunicationService` in `src/delivery/rider-flow/`); `KNOWN_UNIMPLEMENTED_ROUTES` is empty and the security suite audits **123/123 manifest routes implemented**, with access-scoped IDOR/wrong-tenant tests in `rider-communication.spec.ts` and real backend E2E coverage. See `docs/delivery/RIDER-MASKED-CHAT-CALL.md`.
- Chunk 7.4 adds fraud/spoof/abuse rules (velocity, teleport/mock, device change mid-job, repeated cancel/decline, duplicate proof, blacklists) in `src/delivery/fraud/` with new collections `deliveryfraudevents`/`deliveryfraudblacklist` (manifest **39 collections / 114 indexes / 153 ops**) and 4 admin routes (`GET/POST /admin/delivery/fraud/blacklist`, `POST /admin/delivery/fraud/blacklist/{id}/revoke`, `GET /admin/delivery/fraud/events`) -> OpenAPI **122 routes / 106 paths / 144 schemas**; security suite now audits 37 delivery controllers and 115 implemented manifest routes (7 documented later-scope gaps unchanged; `DeliveryFraudAdminController` registered in the reflected controller list).
- Chunk 7.5 adds observability + SLO dashboard route `GET /admin/delivery/observability` and global `DeliveryObservabilityInterceptor` (delivery HTTP metrics + sanitized correlation-linked traces) in `src/delivery/observability/` -> security suite reflects **38 delivery controllers** and **116 implemented manifest routes** (7 documented later-scope gaps unchanged; `DeliveryObservabilityController` registered); OpenAPI **123 routes / 107 paths / 149 schemas**; manifest unchanged **39/114/153**. See `docs/delivery/OBSERVABILITY-SLO.md`.
- Existing domain tests cover route-level controller metadata and service scoping; if live staging providers are enabled, extend `e2e/api-*` suites with the same cross-tenant IDOR matrix against real auth cookies/workspaces.
