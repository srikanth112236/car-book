# Subscription defects SUB1–SUB12 — status

Date: 20 Nov 2026

| ID | Sev | Status | What is now implemented | Remaining |
|---|---|---|---|---|
| SUB1 | P0 | Fixed | Feature matrix is persisted on the SaaS plan (`featureMatrix`) and SuperAdmin updates write to the plan document. | None. |
| SUB2 | P0 | Fixed | Customer, lead and booking quotas are enforced at write; trial monthly revenue cap is now enforced on every payment with override support. | None. |
| SUB3 | P0 | Fixed | Raw body is preserved for `/api/v1/saas/webhook` **and** the booking Razorpay webhook; exact-byte HMAC verification is used. | Live Razorpay acceptance remains external. |
| SUB4 | P0 | Fixed | Plan listing never deletes existing/custom plans; seeding is insert-only when the collection is empty. | None. |
| SUB5 | P0 | Fixed | SaaS invoices are persisted with sequence, plan lookup by `_id` with legacy code fallback, real platform/customer GSTIN, place of supply and credit notes. | None. |
| SUB6 | P0 | External pending | Razorpay plan/mandate fields and renewal records exist. | Live Razorpay Subscriptions/mandate + auto-renew job. |
| SUB7 | P1 | Fixed | Proration preview, change orders, downgrade credit-note issuance and `apply` endpoint update the tenant and subscription. | None. |
| SUB8 | P1 | Fixed | Plan editor exposes vehicle, driver, staff, booking, customer and lead limits with API persistence. | None. |
| SUB9 | P1 | Fixed | Tenant plan options are API-owned; the old static price/code array was removed. | None. |
| SUB10 | P1 | Partial | Trial fee/duration now come from platform settings in trial order, verification, webhook activation and tenant creation; trial activation banner uses the API config. | Some legacy marketing copy still says ₹11/7-day. |
| SUB11 | P1 | Partial | MRR/ARR/ARPU are plan-price-derived from real tenants and plans; trial conversion/past-due metrics added. | Revenue snapshot ledger and true period churn. |
| SUB12 | P1 | Fixed | Promo redemption ledger with unique `(promoCode, companyId)` and atomic `usedCount` increment; duplicate/replay cannot double-count. | None. |

## Summary

- Fixed: **SUB1, SUB2, SUB3, SUB4, SUB5, SUB7, SUB8, SUB9, SUB12**
- Partial: **SUB10, SUB11**
- External: **SUB6**

## Verification

- Backend build: green.
- Backend tests: **20 suites / 90 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

No live Razorpay mandate/subscription acceptance was claimed.
