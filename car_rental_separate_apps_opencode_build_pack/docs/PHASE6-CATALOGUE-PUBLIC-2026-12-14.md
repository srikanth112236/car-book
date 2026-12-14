# Phase 6 — Public catalogue reads the projection (S1)

_Executed 14 Dec 2026. Closes the Phase 6 residual: public pages no longer read
the source models directly, and the static frontend plan fallback is gone._

## Read path

| Public endpoint | Projection kind | Source models |
|---|---|---|
| `GET /api/v1/public/content/pricing` | `public_pricing` | `PricingPlan` |
| `GET /api/v1/public/content/caas-plans` | `public_caas` | `CaasPlan` |
| `GET /api/v1/public/offers` | `tenant_offer` | tenant `Offer` |
| (internal) `GET /api/v1/catalogue` | all kinds | SaaS plans, CaaS plans, pricing, offers, promos |

Projection fields used by the public API:
- pricing: `sourceId` → `_id`, `code` → `slug`, `priceINR` → `price`,
  `metadata.features/featured/order`
- CaaS: `monthlyPrice`, `termMonths`, `kmPerMonth`, `deposit`, `badge`,
  `features`, `featured`, `order`, `currency`
- offers: `title`, `description`, `discount`, `eligibility`, `validTo`; the
  public query also enforces the active window (`validFrom <= now <= validTo`)

## Freshness

- Content admin writes (`createPlan`, `updatePlan`, `removePlan`,
  `createCaasPlan`, `updateCaasPlan`, `removeCaasPlan`) trigger a scoped
  projection rebuild after the write; the 10-minute locked scheduler remains
  the safety net.
- One write path: admins edit `PricingPlan`/`CaasPlan`/`Offer`; public and admin
  reads both consume projections/API, not static lists.

## Static fallback removed

- Deleted the unused static `PLANS` array from
  `car-rental-frontend/src/features/public/data.ts`. CaasPage/HomePage/Pricing
  already load plans from `publicApi`; only image fallbacks remain.

## Tests

- `catalogue-projection.spec.ts` — projection mapping, pruning, company
  scoping, tenant-offer projection.
- `api-catalogue.spec.ts` — public pricing create/update/delete; public CaaS
  create/update/delete; public offer appears then disappears when deactivated,
  with values asserted from the projection.
- UI public smoke (`ui-public.spec.ts`) still passes.

Evidence: backend **62 suites / 267 tests**, frontend **42 tests**,
`api-catalogue` **3/3**, `ui-public` **11/11**, builds/lints green.

## Remaining

None code-side for public reads. Staging parity is a deployment check, not a
blocker: the projection is rebuilt at boot and by the scheduler, and every
admin write refreshes it.
