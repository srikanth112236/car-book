# Booking management gaps B1–B18 — status

Date: 20 Nov 2026

This pass implemented the booking gaps that do not require a live external provider. Load tests, live Razorpay refund/pre-auth, IRP/e-way and legal e-sign certificates remain external.

| ID | Sev | Status | What is now implemented | Remaining |
|---|---|---|---|---|
| B1 | P0 | Code fixed; load pending | Asset-lock lease, two-connection serialization and conflict response exist. | 100-concurrent staging test with real Mongo/Redis evidence. |
| B2 | P0 | Partial | Availability blocks `Maintenance/Inactive/Retired`, and blocks `Assigned/On Trip/Reserved` for new rentals; CaaS-assigned vehicles are therefore rejected. | One shared `asset_allocations` ledger as the single source of hold truth. |
| B3 | P0 | Fixed code | Booking checkout uses Razorpay order → checkout → server verify. Added signed webhook reconciliation for balance and deposit orders, idempotent payment keys and retry-safe order consumption. | Live Razorpay account acceptance. |
| B4 | P0 | Fixed code | Deposit UI with hold/release/forfeit, online deposit collection, deposit ledger rows and invoice line item. | True bank/card pre-auth is provider-dependent. |
| B5 | P1 | External pending | Signed PDF archive, SHA-256, signer roles and provider envelope abstraction exist. | Configure live LC14/Aadhaar e-sign provider and legal retention confirmation. |
| B6 | P1 | Fixed | Manifest edit endpoint, version history, audit and UI editor. Passenger-count validation still applies on every edit. | None. |
| B7 | P1 | Code fixed; live pending | Refund request, second approver, Razorpay refund API, pending sync and idempotent ledger. | Live Razorpay refund acceptance. |
| B8 | P1 | Fixed | Place-of-supply/IGST and tax-inclusive rate-card math are implemented server-side. | None. |
| B9 | P1 | Partial | Credit notes and GSTR-1 export exist. | IRN/e-invoice and e-way bill need IRP/GSTN credentials and signing. |
| B10 | P1 | Fixed | Timezone-aware branch hours and max-trips/max-duty fatigue rules are enforced in availability. | None. |
| B11 | P1 | Partial | Secure customer tracking link, 30-second refresh UI and vehicle position endpoint exist. | Multi-leg/relay model and relay updates. |
| B12 | P1 | Partial | Inspection templates now support `assetClass` and required checklist items; approved handover is rejected when configured required items are missing. | Template-management UI and class-default template seeding. |
| B13 | P2 | Fixed | Booking quota is period-scoped through the central quota service, not a lifetime count. | None. |
| B14 | P2 | Fixed | Multi-stop route pricing: per-stop fee and route-km line items are supported in package pricing and rate cards. | None. |
| B15 | P2 | Partial | Automatic no-show sweep, grace window, audit and event exist. | Configurable no-show penalty/charge workflow. |
| B16 | P2 | Partial | Waitlist collection, add/list/cancel APIs and automatic “offered” promotion on cancellation. | Per-branch overbooking caps and waitlist conversion UI. |
| B17 | P2 | Partial | Recurring weekly/monthly series API, materialisation, conflict capture and cancel. | Admin UI and scheduler-driven future materialisation. |
| B18 | P2 | Partial | Three-way booking/payment/invoice reconciliation API with exception queue. | Daily scheduled job and finance UI drill-down. |

## Truthful completion summary

- **Fully code-complete:** B3, B4, B6, B8, B10, B13, B14.
- **Implemented but still requires load/live/provider evidence:** B1, B7.
- **Partial:** B2, B9, B11, B12, B15, B16, B17, B18.
- **External/provider-blocked:** B5, B9 IRN/e-way, B7 live refund, B3/B4 live Razorpay.

## Verification

- Backend build: green.
- Backend tests: **20 suites / 90 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.

No live Razorpay, IRP/e-way, Aadhaar e-sign, Azure load test or staging evidence was produced.
