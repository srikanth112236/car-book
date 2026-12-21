# Local Rides - Daily Settlement Reconciliation, Variance Report, Exception Queue & CSV Export (Phase 5.5)

Date: 21 Dec 2026
Status: **COMPLETE (internal provider-report/bank-credit import, daily variance reconciliation, exception queue, CSV export, admin ops page + tests + docs).** Live provider report/bank statement delivery automation and external finance/legal sign-offs remain OPEN; dev/test adapters remain non-live and no settlement flag is enabled by code alone.

## Scope delivered

- Two new settlement reconciliation source collections/schemas (manifest now **19 collections / 83 indexes / 102 migration ops**; each collection + index has a rollback op):
  - `settlement_provider_report_entries` (`src/rides/finance/schemas/ride-settlement-provider-entry.schema.ts`, 5 indexes): normalized daily provider settlement report rows per `(companyId, provider, providerEntryId)` with deterministic `reportEntryId` (`sre_<24hex>`), IST `reportDate`, `providerReference`, optional `transferId/rideId/riderId`, `grossPaise`, `feePaise`, `netPaise` (`gross - fee = net` validated, fee includes provider fee + tax), `currency`, `status` (`settled|pending|failed|reversed` with aliases normalized), `utr` (bank credit reference), optional `settledAt`.
  - `settlement_bank_credits` (`src/rides/finance/schemas/ride-settlement-bank-credit.schema.ts`, 4 indexes): one row per `(companyId, bankReference)` with deterministic `bankCreditId` (`sbc_<24hex>`), IST `creditDate`, `bankReference` (UTR/reference), optional `providerReference`, `amountPaise > 0`, `currency`, bounded `narration`, optional `creditedAt`. Raw bank account numbers are never stored.
- Pure rules `src/rides/finance/ride-settlement-daily-reconciliation.rules.ts` (no I/O): import normalization/validation, IST date/range helpers (`date` or `from/to` max 31 days), provider status normalization, deterministic ids, daily variance report builder, exception queue merge, RFC-4180 CSV builder.
- `RideSettlementReconciliationService` (`ride-settlement-reconciliation.service.ts`):
  - Idempotent provider-report and bank-credit imports: validates all rows first, checks existing by deterministic id/natural key, identical replays count as duplicates, conflicting replays fail closed (`409 RIDE_SETTLEMENT_RECONCILIATION_INVALID` reason `PROVIDER_REPORT_ENTRY_CONFLICT` / `BANK_CREDIT_CONFLICT`) without partial inserts; audits `rides.settlement.provider_report_imported` / `rides.settlement.bank_credits_imported`.
  - Daily report (`buildDailyReport`/`getDailyReport`): loads provider rows for the IST date, the daily internal transfer set (provider-matched refs/transferIds/rideIds plus internally `paid`/`reversed` transfers with `paidAt` in the IST day), immutable ride financials for those rides, ledger `settlement_payout`/`payout_fee` entries for those transfers, and bank credits for the credit date; computes deterministic totals, variances, line rows and exceptions.
  - Exception queue (`listDailyExceptions`): one date or inclusive `from/to` range (max 31 days); merges each day's daily variance exceptions + Phase 5.3 transfer exceptions and dedupes by `exceptionId` (severity high→medium→low, date, type, id).
  - CSV export (`exportDailyCsv`): line-level CSV from the same report rows with CRLF; columns are the canonical `RIDE_SETTLEMENT_DAILY_CSV_COLUMNS`, numeric column sums equal the daily report totals; audits `rides.settlement.daily_csv_exported`.
- Admin routes added to `RideSettlementAdminController` (all `rides.settlements.manage` + `RIDES_ENABLED`, tenant-scoped); contract now **62 routes / 55 paths / 77 schemas / 33 global error codes**; `docs/rides/openapi-rides.json` regenerated:
  - `POST /api/v1/admin/rides/settlements/provider-report` (Idempotency-Key required) → `RideProviderSettlementReportImportResultDto`
  - `POST /api/v1/admin/rides/settlements/bank-credits` (Idempotency-Key required) → `RideBankCreditImportResultDto`
  - `GET /api/v1/admin/rides/settlements/daily?date=YYYY-MM-DD` → `RideSettlementDailyReconciliationDto`
  - `GET /api/v1/admin/rides/settlements/daily/exceptions?date=|from=&to=` → `RideSettlementExceptionDto[]`
  - `GET /api/v1/admin/rides/settlements/daily/csv?date=` → `RideSettlementDailyCsvDto` (`filename`, `contentType: 'text/csv; charset=utf-8'`, `date`, `rowCount`, `csv`, `totals`)
- Admin ops page `car-rental-frontend/src/features/rides-admin/pages/RidesSettlementsPage.tsx` + API helper `rides-settlements.api.ts`, routed at `/admin/rides/settlements` (permission `rides.settlements.manage`, nav item "Rides settlements"):
  - IST date selector, daily report refresh, matched/variance status, summary cards (provider report, transfers/ledger, ride financials, bank credits, exceptions), variance table, exception queue table, line-row preview, CSV export download, and JSON paste forms for idempotent provider-report and bank-credit imports.
  - API tests cover endpoint/query calls, idempotency headers, JSON validation helpers, IST date helper, CSV download helper.

## Daily reconciliation model

Daily set (for one IST date `YYYY-MM-DD`, default today IST):
- Provider report rows with `reportDate === date`.
- Internal transfers matched to those provider rows by `providerReference` (or provider reference equal to internal transferId) / `transferId` / `rideId`, plus transfers with `status in (paid, reversed)` and `paidAt` inside the IST day bounds.
- Immutable ride financials for rides of those transfers.
- Ledger entries with `type in (settlement_payout, payout_fee)` and `referenceId` in the daily transfer ids.
- Bank credits with `creditDate === date`.

Matching and exceptions:
- Provider row → transfer match by provider reference / transfer id / ride id. Provider row with no internal transfer → `UNKNOWN_PROVIDER_TRANSFER` (`expected 0`, `actual providerNet`). Internal daily transfer with no provider row → `MISSING_PROVIDER_REPORT_ROW`.
- Provider status must correspond to internal status (`paid → settled`, `reversed → reversed`, `failed/cancelled → failed`, other active states → `pending`); mismatch → `PROVIDER_TRANSFER_STATUS_MISMATCH`.
- Provider `grossPaise` must equal the internal provider payout amount (`netPayoutPaise`, falling back to riderTransfer for legacy rows); mismatch → `PROVIDER_AMOUNT_VARIANCE`.
- Missing immutable financial for a daily transfer ride → `MISSING_RIDE_FINANCIAL`.
- Phase 5.3 transfer exceptions are included for daily transfers: `FINANCIAL_MISMATCH`, `LEDGER_SETTLEMENT_PAYOUT_MISSING|MISMATCH`, `LEDGER_PAYOUT_FEE_MISSING|MISMATCH|UNEXPECTED_PAYOUT_FEE`, `PAYOUT_AMOUNT_INCONSISTENT`, `TRANSFER_FAILED`, `TRANSFER_RELEASE_BLOCKED`, `TRANSFER_REVERSAL_FAILED`, etc. Non-paid transfers (e.g. reversed rows reported on a later date) are not flagged for keeping their original settlement ledger entry; paid transfers are checked for missing/unexpected payout postings.
- Bank credits match provider rows by UTR/bank reference first, then by provider reference (or transfer id). Settled provider rows (`netPaise > 0`) require a matching bank credit with the exact net amount: missing → `BANK_CREDIT_MISSING`, amount difference → `BANK_CREDIT_AMOUNT_MISMATCH`. Non-settled provider rows with a bank credit → `BANK_CREDIT_UNEXPECTED`. Bank credits with no matched provider row → own `bank_credit` row + `UNMATCHED_BANK_CREDIT`.

Variance report (each `{ code, label, expectedPaise, actualPaise, variancePaise: actual - expected, severity }`, always 8 rows):
| Code | Expected | Actual |
|---|---|---|
| `PROVIDER_GROSS_VS_TRANSFER_NET` | transfers `netPayoutPaise` sum | provider report `grossPaise` sum |
| `PROVIDER_NET_VS_BANK_CREDITS` | provider report `netPaise` sum | bank credits `amountPaise` sum |
| `LEDGER_PAYOUT_VS_TRANSFERS` | transfers `netPayoutPaise` sum | ledger `settlement_payout` debits sum |
| `LEDGER_FEE_VS_TRANSFERS` | transfers `payoutFeePaise` sum | ledger `payout_fee` debits sum |
| `FINANCIAL_GROSS_VS_TRANSFERS` | transfers `grossChargePaise` sum | ride financials `totalChargePaise` sum |
| `FINANCIAL_COMMISSION_VS_TRANSFERS` | transfers `commissionPaise` sum | ride financials `commissionPaise` sum |
| `FINANCIAL_PLATFORM_FEE_VS_TRANSFERS` | transfers `platformFeeChargePaise` sum | ride financials `platformFeeChargePaise` sum |
| `FINANCIAL_RIDER_SHARE_VS_TRANSFERS` | transfers `riderTransferPaise + duesOffsetPaise` sum | ride financials `riderFareNetPaise` sum |

`unexplainedVariancePaise = Σ |variancePaise|`; `matched = exceptionCount === 0 && unexplainedVariancePaise === 0`. `report.rows` is the line-level union of transfer/provider obligations + unmatched bank-credit rows; provider/transfer/ledger/bank/financial totals are derived so row sums always equal report totals.

CSV columns (`RIDE_SETTLEMENT_DAILY_CSV_COLUMNS`):
`date,rowType,providerReference,providerEntryIds,transferId,rideId,riderId,providerGrossPaise,providerFeePaise,providerNetPaise,riderTransferPaise,duesOffsetPaise,platformSharePaise,grossChargePaise,commissionPaise,platformFeeChargePaise,netPayoutPaise,payoutFeePaise,ledgerSettlementPayoutPaise,ledgerPayoutFeePaise,bankCreditPaise,bankReference,providerStatus,transferStatus,exceptionTypes`
CSV cells are RFC-4180 escaped, line endings CRLF, `exceptionTypes` semicolon-joined; `totals` in `RideSettlementDailyCsvDto` equals the report totals and the sum of the CSV numeric columns.

## Errors and disclosures

- Local `400/409 RIDE_SETTLEMENT_RECONCILIATION_INVALID` (not added to global `RIDE_ERROR_CODES`; global count stays 33):
  - `400`: `INVALID_INPUT`, `MISSING_IDENTITY`, `INVALID_PROVIDER`, `ENTRIES_REQUIRED`, `INVALID_ENTRY`, `INVALID_REPORT_DATE`, `INVALID_DATE_RANGE`, `DATE_RANGE_TOO_LARGE`, `DUPLICATE_PROVIDER_ENTRY_ID`, `DUPLICATE_BANK_REFERENCE`, `PROVIDER_NET_MISMATCH`, `INVALID_PROVIDER_STATUS`, `INVALID_REFERENCE`, `INVALID_AMOUNT`, `UNSUPPORTED_CURRENCY`, `INVALID_DATE`, `INVALID_NARRATION`.
  - `409`: `PROVIDER_REPORT_ENTRY_CONFLICT`, `BANK_CREDIT_CONFLICT`.
- Existing `403 RIDE_FORBIDDEN` without tenant scope; `RIDES_ENABLED`/`rides.settlements.manage` guard on all admin routes.
- Provider/bank imports are admin-supplied normalized statements; production provider report/bank statement automation and real bank data feeds remain OPEN and must not be fabricated by code.
- Audit actions: `rides.settlement.provider_report_imported`, `rides.settlement.bank_credits_imported`, `rides.settlement.daily_csv_exported` (each with tenant, actor, date/statement, counts/totals only; no sensitive bank/card data).

## Tests

- `ride-settlement-daily-reconciliation.rules.spec.ts` (7 tests): dates/IST day bounds/date ranges (single/range/default/invalid/max 31 days), provider report import normalization + validation reasons, bank credit normalization + validation, matched instant-fee dataset with zero variance + CSV header/totals match, dues-offset + standard + reversed-provider reconciliation, cross-source variance/exception detection (provider amount/status mismatch, unknown provider, missing provider row, bank credit mismatch/missing/unmatched, missing financial, ledger payout_fee missing) + exception queue merge/dedupe/sort, CSV escaping/unmatched bank credit totals.
- `ride-settlement-reconciliation.service.spec.ts` (3 tests): idempotent provider/bank imports + conflict fail-closed + audit + tenant isolation + daily report/zero variance/CSV export audit; no partial insert on conflicts + cross-tenant row ids independent; variance report + exception queue date/range + 31-day range rejection.
- `src/rides/integration/ride-settlement-reconciliation.spec.ts` (1 test): real settlement transfer service + real append-only ledger (free instant transfer, net 34000) + real reconciliation service with simulated provider report + bank credit → matched report, zero exceptions/variance, CSV totals equal report totals, empty exception queue.
- Contract/schema/wiring updates: `ride-contracts.spec.ts` (62 routes / 55 paths), DTO registry array overrides, `rides-index-manifest.spec.ts` + `rides-schema-index-sync.spec.ts` (new collections/indexes), `ride-controllers.wiring.spec.ts` (5 new methods), regenerated OpenAPI (62/55/77).
- Frontend: `rides-settlements.api.test.ts` (4 tests) for API calls/idempotency/JSON validation/IST date/CSV download helper; frontend `tsc --noEmit` clean.

## Remaining open items

- Real Razorpay Route settlement report + bank statement integration/staging E2E and automated provider report/bank credit ingestion (scheduled job) remain OPEN.
- Phase 5.6 compliance-gated launch mode/manual payout path landed in `COMPLIANCE-GATED-LAUNCH-MODE.md`; external finance/CA/GST/escrow/legal/DPDP sign-offs remain OPEN and settlement/cash flags stay off until recorded.
- Load test at 10x projected peak and p95 webhook processing lag target remain OPEN.
