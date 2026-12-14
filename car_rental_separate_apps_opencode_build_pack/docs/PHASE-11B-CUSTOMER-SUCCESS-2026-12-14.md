# Phase 11B — Customer success (M12)

Date: 14 Dec 2026

Closes M12 in `docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md`.

## What changed

### Health scoring

- `CustomerSuccessService` computes a 0–100 score from six factors:
  recency (30), completed trips (20), lifetime spend (20), failed payments (15),
  open support tickets (10) and review rating (5).
- Bands: `healthy` ≥ 75, `watch` ≥ 50, `at-risk` < 50; an explicit churn makes
  the customer `churned` with score 0.
- Every run writes one `customerhealthsnapshots` row per customer/day (unique
  `companyId + customerId + day`) and updates the latest value on the customer.
- The daily `customer-health` scheduler job recomputes every company under a
  named lock. Admin-triggered recompute is also available.

### Churn capture

- `POST /customers/:id/churn` accepts a validated reason (`price`, `service`,
  `availability`, `competitor`, `no_need`, `payment_issue`, `other`) plus a
  500-char note; `DELETE /customers/:id/churn` reactivates.
- Churn is reflected immediately in the band, summary and win-back audience.

### Lifecycle audiences and campaigns

- `GET /customers/success/audience?segment=at-risk|win-back|watch|healthy`
  returns a deduplicated audience.
- `POST /customers/success/campaign` resolves the segment and dispatches through
  the existing `CampaignsService`; notification preferences (marketing/email
  opt-outs) still apply per customer.

### API and UI

- `GET /customers/success/summary`, `GET /customers/success` (band/reason/
  search/branch filters, paginated), `GET /customers/:id/success` (latest +
  history), `POST /customers/success/recompute`.
- Admin route `/admin/customers/success` with summary cards, health queue,
  churn drawer, reactivate action and a lifecycle-campaign drawer.
- Dashboard “Customer health” card links to the queue.
- NAV: Customer success under CRM.

### Incidental truth/data fix

- Portal `track` now returns the latest **50** bookings (was 20). The customer
  “My trips” test grew past 20 real bookings during repeated runs; the older
  limit hid a just-created booking and made the UI test flaky.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green |
| Backend unit | **65 suites / 286 tests** |
| Frontend typecheck / build / lint | green |
| Frontend unit | **13 files / 45 tests** |
| `api-customer-success` | **1/1** |
| `ui-customer-success` | **1/1** |
| Full desktop Playwright | **141/141** |
| OpenAPI | regenerated, **606 paths** |

New tests:
- `customer-success.spec.ts` — score bands, missing-data default, daily snapshot
  upsert, audience dedupe, churn capture, empty-audience rejection.
- `api-customer-success.spec.ts` — create → recompute → at-risk queue → lifecycle
  campaign dispatch → churn → churned/win-back → invalid reason 400 →
  reactivate.
- `ui-customer-success.spec.ts` — summary/queue/campaign controls render.

## Remaining

Phase C (M14 contract lifecycle) is next; see
`docs/PHASE-11-INTERNAL-CLOSURE-PLAN.md`.
