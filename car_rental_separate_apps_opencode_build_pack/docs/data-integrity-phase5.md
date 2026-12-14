# Phase 5 data integrity runbook

These scripts are safe-by-default: they print a dry run unless `--apply` is
passed. Run them from `car-rental-backend`.

## 1. Test handover cleanup

For a submitted pickup created during verification:

```bash
node scripts/cleanup-verification-handover.js --booking=BK-000166 --company=comp_demo_seed01
node scripts/cleanup-verification-handover.js --booking=BK-000166 --company=comp_demo_seed01 --apply
```

It refuses to touch started or closed bookings and only removes a submitted
pickup inspection.

## 2. Payment summary reconciliation

The ledger is the source of truth for paid amounts. `paymentSummary.totalAmount`
comes from the booking pricing snapshot.

```bash
node scripts/reconcile-payment-summaries.js
node scripts/reconcile-payment-summaries.js --apply
```

It writes `booking.payment_summary.reconciled` to the audit log for every
correction.

## 3. Legacy handover records

Historical handovers with readings but no approval state are marked explicitly:

- `status: recorded_legacy`
- `source: legacy_import`
- `legacyRecorded: true`

```bash
node scripts/migrate-legacy-handovers.js
node scripts/migrate-legacy-handovers.js --apply
```

They are not retro-approved.

## 4. Purpose-bound QR tokens

Active bookings that only have the legacy single pass receive pickup and return
tokens. The legacy token is retained for compatibility.

```bash
node scripts/provision-legacy-qr-tokens.js
node scripts/provision-legacy-qr-tokens.js --apply
```

## 5. Audit verification and repair

```bash
node scripts/verify-audit-chain.js
node scripts/export-audit-repair-report.js --out=../docs/audit-repair-report.json
```

Repair details are in `docs/audit-chain-repair.md`.
