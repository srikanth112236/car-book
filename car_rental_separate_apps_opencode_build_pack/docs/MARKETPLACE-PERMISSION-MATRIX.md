# Marketplace permission matrix (Wave G)

One matrix, enforced twice: backend guards first, frontend nav/route guards mirrored.
Every marketplace HTTP handler must carry `@RequirePermissions(...)` or `@Public()` -
enforced by `marketplace-guard-coverage.spec.ts`, which fails the build otherwise.

Roles: SUPERADMIN, SUPPORT_ENGINEER, BILLING_MANAGER, SALES_PARTNER, TENANT_ADMIN,
STAFF, SALES_EXECUTIVE, SALES_REP, DRIVER, CUSTOMER, VENDOR_ADMIN, VENDOR_STAFF.

## Capabilities

| Capability | Endpoints | Permission key | Allowed roles |
|---|---|---|---|
| Browse public catalog | `GET /public/marketplace/listings`, `/:id`, `/categories` | public | everyone (no auth) |
| Quote / book as customer | `POST /public/marketplace/quote`, `/bookings` | public | everyone (rate-limited) |
| Submit review / raise dispute | `POST /public/marketplace/reviews`, `/disputes` | public | everyone (verified booking + phone) |
| Read own seller profile | `GET /marketplace/sellers/me`, `.../overview`, `.../kyc` | `marketplace.listings.view` | VENDOR_ADMIN, VENDOR_STAFF, TENANT_ADMIN |
| Edit own seller profile / KYC | `PATCH /marketplace/sellers/me`, `POST .../kyc` | `marketplace.listings.manage` | VENDOR_ADMIN |
| Request payout method | `POST /marketplace/sellers/me/payout-method` | `marketplace.settlements.view` | VENDOR_ADMIN |
| View own earnings | `GET /marketplace/sellers/me/earnings` | `marketplace.settlements.view` | VENDOR_ADMIN |
| Tenant opt-in / settings | `POST /marketplace/sellers/tenant-enable`, `PATCH .../tenant-settings` | `settings.manage` + feature `marketplace` | TENANT_ADMIN |
| Manage sub-vendors | `/marketplace/sellers/sub-vendors*` | `marketplace.sellers.manage` | TENANT_ADMIN |
| Admin seller list / 360 | `GET /marketplace/sellers`, `/:id`, `/:id/360` | `marketplace.sellers.manage` | SUPERADMIN, SUPPORT_ENGINEER (read) |
| KYC queue / review | `GET .../kyc-queue`, `POST /:id/kyc/review` | `marketplace.sellers.manage` | SUPERADMIN (approve), SUPPORT_ENGINEER (review) |
| Seller approve / reject / suspend | `POST /marketplace/sellers/:id/{approve,reject,suspend,reactivate}` | `marketplace.sellers.manage` | SUPERADMIN |
| Listing create / edit / submit / pause | `/marketplace/listings*` (seller routes) | `marketplace.listings.manage` | VENDOR_ADMIN, TENANT_ADMIN |
| Listing read | `GET /marketplace/listings*` | `marketplace.listings.view` | VENDOR_ADMIN, VENDOR_STAFF, TENANT_ADMIN, STAFF (granted) |
| Listing moderation | `GET .../review-queue`, `POST /:id/moderate` | `marketplace.sellers.manage` | SUPERADMIN |
| Booking inbox | `GET /marketplace/seller-bookings` | `bookings.view` | VENDOR_ADMIN, VENDOR_STAFF, TENANT_ADMIN |
| Booking actions | `POST /marketplace/seller-bookings/:id/{confirm,decline,start,complete}` | `bookings.edit` | VENDOR_ADMIN, VENDOR_STAFF |
| Settlements list | `GET /marketplace/settlements` | `marketplace.settlements.view` | SUPERADMIN, BILLING_MANAGER, TENANT_ADMIN |
| Generate / approve settlement | `POST /marketplace/settlements/generate`, `/:id/approve` | `marketplace.settlements.manage` | SUPERADMIN, BILLING_MANAGER |
| Commission rules | `GET /marketplace/settlements/commission-rules`, `POST/PATCH ...` | view / manage | SUPERADMIN, BILLING_MANAGER |
| Reconciliation | `GET /marketplace/settlements/reconciliation` | `marketplace.settlements.manage` | SUPERADMIN, BILLING_MANAGER |
| Reviews console | `GET /marketplace/trust/reviews`, reply | `marketplace.disputes.view` | SUPERADMIN, SUPPORT_ENGINEER, VENDOR_ADMIN (reply) |
| Review moderation | `POST /marketplace/trust/reviews/:id/moderate` | `marketplace.sellers.manage` | SUPERADMIN |
| Disputes list / detail / respond | `/marketplace/trust/disputes*` | `marketplace.disputes.view` / `manage` | SUPERADMIN, SUPPORT_ENGINEER, VENDOR_ADMIN |
| Dispute decision | `POST /marketplace/trust/disputes/:id/decide` | `marketplace.disputes.manage` | SUPERADMIN |
| Risk console | `GET /marketplace/trust/risk` | `marketplace.sellers.manage` | SUPERADMIN |
| Pool create / manage | `/marketplace/pools*` | `marketplace.pools.manage` | VENDOR_ADMIN, TENANT_ADMIN |
| Pool browse / join (public) | `/public/marketplace/pools*` | public | everyone |
| One-way listing config | listing `oneWay` field | `marketplace.oneway.manage` | VENDOR_ADMIN, TENANT_ADMIN |

## Data scope (independent of the permission key)

- Platform operators: all rows.
- Vendor workspace (`VENDOR_ADMIN`/`VENDOR_STAFF`): only sellers whose `vendorUserIds` include the user; a sub-vendor never sees a sibling or the parent's settlements.
- Tenant (`TENANT_ADMIN`/`STAFF`): only sellers with `ownerId`/`tenantId` equal to the workspace company.
- Customer: only their own booking by number + phone verification.

## Enforcement points

- Backend: `JwtAuthGuard` `@RequirePermissions`, service-level scope checks, `SuperAdminGuard` for platform controllers.
- Frontend: `ROUTE_PERMISSIONS` + `RequirePermission` + `VENDOR_NAV`/`ADMIN_NAV`/`SUPERADMIN_NAV` gating.
- Tests: `marketplace-guard-coverage.spec.ts` (decorator presence + known keys), service isolation specs, `roles.spec.ts`.
