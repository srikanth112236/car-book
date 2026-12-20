# Marketplace operations runbook

Date: 17 Dec 2026

## Signals to watch

- Public catalog errors / empty results when sellers are live
- Quote-to-booking conversion, payment failures (D5)
- Ledger vs settlement differences (`GET /marketplace/settlements/reconciliation`)
- Pending settlements older than 7 days
- Open disputes and SLA-overdue cases
- KYC queue age

## Common incidents

### A seller cannot create listings
1. Check seller status: `GET /marketplace/sellers/:id` - must be `approved`.
2. Check `marketplaceEnabled` on the seller.
3. Check the `marketplace` feature is enabled for the tenant (tenant settings / plans).
4. Check the user has `marketplace.listings.manage` and is bound to the seller (`vendorUserIds`).

### A listing is not visible to the public
Only `live` listings of `approved` + enabled sellers appear. Check the listing status, its documents (expired insurance blocks publish), and whether the seller was suspended - suspension hides everything immediately.

### A settlement cannot be generated
- "No unsettled ledger entries" - nothing completed in the period.
- "N open dispute(s)" - the risk hold. Resolve or close the cases first (`/marketplace/trust/disputes/:id/decide`).
- Then approve the batch; the provider transfer stays external until the Razorpay Route transfer reference exists.

### A payout is marked processed but the bank shows nothing
`processVendorSettlement` now refuses to mark processed without `razorpayRouteTransferId`. If a settlement has a transfer id but no money arrived, check the Razorpay Route dashboard for that transfer id before touching the record. Never clear the field to force a status.

### A dispute SLA is overdue
Open `/vendor/disputes` for the seller and `/marketplace/trust/disputes` for support. Escalate to the platform owner; every decision is audit-logged.

### KYC stuck in review
`GET /marketplace/sellers/kyc-queue`. Approve or reject with a reason; the seller sees the reason and can resubmit. Rejection without a reason is rejected by the API.

## Money rules (do not break these)

- Ledger entries are append-only. Corrections are new entries (`adjustment`), never edits.
- A settlement claims entries by writing `settlementId`; deleting or editing a settlement does not return them silently - investigate instead.
- Approving a settlement is not a transfer. Only a provider webhook may mark a settlement `processed`.

## Escalation

1. On-call engineer
2. Marketplace owner (product)
3. Platform owner for money or legal decisions
