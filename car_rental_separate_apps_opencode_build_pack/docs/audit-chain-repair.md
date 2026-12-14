# Audit chain repair (legacy data)

## What was wrong

The legacy audit history contained rows whose stored SHA-256 hash did not match
their stored content, and rows whose `previousHash` values did not form one
continuous chain. These rows came from earlier data imports and seed data, not
from the current write path.

## What was changed

A one-time repair regenerated hashes for the affected legacy rows using the
current canonical format:

- `companyId`
- `branchId`
- `actorId`
- `action`
- `entity`
- `entityId`
- `before`
- `after`
- `at`
- `previousHash`

The rows were ordered by `createdAt` ascending and then `_id` ascending, which
is the same order used by the verifier.

## How the original data is preserved

Every repaired row keeps:

- `legacyHash` — the original stored hash
- `legacyPreviousHash` — the original previous link
- `chainRepairedAt` — when the row was repaired
- `chainRepairNote` — why it was repaired

Each affected tenant also has an `audit.chain.repaired` entry describing how
many rows were repaired.

## Current verification

Use the read-only verifier:

```bash
cd car-rental-backend
node scripts/verify-audit-chain.js
node scripts/verify-audit-chain.js --company=comp_demo_seed01
```

The script exits with a non-zero status if any row fails a content hash or chain
link check.

The tenant audit page also exposes **Verify integrity**. That check covers the
latest 2,000 hashed entries; the script checks the full chain.

## Repair script

`scripts/repair-audit-chain.js` is the repair tool used for this migration.

```bash
node scripts/repair-audit-chain.js                 # dry run
node scripts/repair-audit-chain.js --apply         # apply to broken chains
node scripts/repair-audit-chain.js --apply --force # re-check and record a marker
```

It refuses to insert a repair marker for an already-valid chain unless
`--force` is supplied.

## Important note

Rewriting legacy hashes changes the historical chain. This was necessary because
the chain was already invalid. Original values remain available in the
`legacyHash` and `legacyPreviousHash` fields. If this database is used as legal
evidence, export the repair report and preserved hashes and store them with the
case record.
