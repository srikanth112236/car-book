# Delivery Payments, Escrow, Payouts & COD (Track 8 / Chunk 8.1)

Date: 20 Dec 2026
Status: **Chunk 8.1 code foundations landed (including live HTTP UPI QR/payout adapters, rider payout destination onboarding and Razorpay test/demo support); NOT DONE - blocked on external live keys, sandbox/production provider evidence, COD/UPI live provider + remittance owner, live payout provider + destination/fund-account evidence, finance reconciliation evidence, Finance sign-off, GST approval and escrow/refund policy sign-off.**

Scope: live Razorpay delivery payment adapter (orders, signed webhooks, refunds) with non-production test/demo mode, verified booking-payment capture settlement, live HTTP UPI QR fallback adapter, live HTTP rider payout adapter + encrypted rider payout destination onboarding, payments readiness/GST reconciliation rules, and honest fail-closed boundaries. Production never treats test keys, env references or script output as live sign-off.

---

## 1. What landed

### Razorpay payment adapter + test/demo mode (`src/delivery/providers/razorpay-payment.provider.ts`)

- Implements `PaymentProvider` (`name: 'razorpay'`, `devMode: false`, `live: true` only with `rzp_live_*` keys).
- Selected by `DELIVERY_PAYMENT_PROVIDER=razorpay`. Required credentials: `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` (existing `RAZORPAY_API_BASE` default `https://api.razorpay.com/v1`, `RAZORPAY_TIMEOUT_MS` default 15000, clamp 1000-60000).
- Production validation: a live key id (`rzp_live_...`) and non-placeholder secrets are required; placeholders (`change-me`, `placeholder`, known dev defaults) are rejected; missing credentials, invalid key ids, dev adapter selection in production and test keys in production all fail closed.
- **Test/demo mode**: outside production, `rzp_test_*` keys are accepted (`validateRazorpayDeliveryConfig` -> `{ ok: true, mode: 'test' }`, provider `live: false`, `devMode: false`) so sandbox/demo verification can run against the same REST contract. Test-mode refunds use explicit `DELIVERY_TEST_REFUND_DISCLOSURE` (no real money); test-mode capture webhooks can settle non-production intents while rows remain labelled `live: false`. Production rejects `rzp_test_*` with `RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION`.
- `createOrder`: `POST {base}/orders` with Basic auth, integer paise amount, `currency: 'INR'`, receipt truncated to Razorpay's 40-char limit, notes, and `X-Razorpay-Idempotency-Key` when supplied. Rejects non-INR/zero amounts, requires response id + matching amount/currency, and maps HTTP/network/timeout errors to 503 `PAYMENT_PROVIDER_UNAVAILABLE`.
- `verifyWebhook`: HMAC-SHA256 over the exact raw request body with `RAZORPAY_WEBHOOK_SECRET` using timing-safe comparison. Missing/invalid signature returns `{ valid: false }` (`MISSING_SIGNATURE_HEADERS` / `INVALID_SIGNATURE`); invalid credentials return `PROVIDER_NOT_CONFIGURED:*`. Event id uses explicit `X-Razorpay-Event-Id`, then payload `id`/`eventId`, otherwise deterministic `evt_<sha256(rawBody)[0:24]>` so duplicate webhook deliveries are idempotent.
- `createRefund`: `POST {base}/payments/{paymentReference}/refund` with paise amount, `speed: 'normal'`, optional receipt/notes and `X-Razorpay-Idempotency-Key`; validates response id/payment id/amount/currency; maps `processed|pending|failed` with explicit live/test disclosure. Network/HTTP/invalid responses fail closed.
- No card/bank data or secrets are logged/stored; live credential validity is **not** assumed from syntax and must still be proven by provider smoke/sandbox evidence.

Provider interface (`src/delivery/providers/provider.interfaces.ts`) adds `RefundPaymentInput`, `RefundPaymentResult` and `PaymentProvider.createRefund`. `DevPaymentProvider.createRefund` returns a deterministic `dev_rfnd_*` no-op fixture with `DELIVERY_DEV_REFUND_DISCLOSURE`; `UnavailablePaymentProvider.createRefund` fails closed with 503 `PROVIDER_NOT_CONFIGURED`.

### Payment webhook verification + booking settlement

- Route unchanged: `POST /webhook/delivery/payment` (raw body preserved in `main.ts`; contract headers remain `X-Delivery-Signature` + `X-Delivery-Timestamp`). The controller also accepts `X-Delivery-Event-Id`, `X-Razorpay-Signature` and `X-Razorpay-Event-Id`; OpenAPI documents the Razorpay headers as optional alternatives for live events.
- Pure normalizer `src/delivery/payments/delivery-payment-webhook.rules.ts` supports flat dev payloads and nested Razorpay events (`payload.payment.entity`, `payload.order.entity`, `payload.subscription.entity`, `payload.refund.entity`) and extracts order id, payment id/reference, paise amount, currency, notes/company/rider/subscription ids and failure reason. Unlabelled root numbers are never guessed as amounts.
- `RiderSubscriptionService.handlePaymentWebhook` uses the normalizer; subscription activation/renewal/failure paths reject success events whose payload currency is non-INR or whose paise amount does not equal the subscription `totalAmount` when amount is present.
- `DeliveryPaymentService.settleBookingPaymentFromWebhook` (called by the same webhook when no subscription matches):
  - rejects dev/no-op intents (`DEV_PAYMENT_NOT_CAPTURABLE`) so they never become `paid`; non-production Razorpay test-mode intents (`devMode:false`, `live:false`) can be settled to exercise sandbox webhook flows and remain labelled `live:false`; production configuration rejects test keys;
  - enforces company, provider order, amount (when supplied), currency and event classification guards;
  - on success atomically moves the intent `pending|created -> paid` (`paidAt`, `paymentReference`, `paymentEventId`), posts the existing ledger stub `stub_pending -> posted` (`postedAt`, `paymentReference`, `paymentEventId`), updates job `payment` snapshot (`status:'paid'`, reference/event/paidAt) and audits `delivery.payment.captured`;
  - on failure marks pending live intent `failed` (`failureReason`, `failedAt`, event id), leaves the ledger `stub_pending`, updates the job snapshot and audits `delivery.payment.failed`;
  - duplicate captures/failures return `duplicate:true` without double mutation; stale success after failure returns `PAYMENT_INTENT_NOT_PENDING`; failure after paid returns `PAYMENT_ALREADY_PAID`.
- Schema additive fields only: `deliverypaymentintents` (`paymentReference`, `paymentEventId`, `paidAt`, `failedAt`, `failureReason`), `deliveryledgerentries` (`postedAt`, `paymentReference`, `paymentEventId`), `WebhookAckDto` (`paymentStatus?`, `intentId?`). No new collections/indexes: manifest unchanged **39 collections / 114 indexes / 153 ops**; rollback OK.
- `DeliveryPaymentService.refundBookingPayment` validates positive INR amount/payment reference and delegates to the configured provider. **No admin refund execution route, dispute auto-refund or escalation UI is wired yet** - dispute resolution remains a provisional quote pending Finance/refund policy sign-off.

### Live HTTP UPI QR fallback adapter (`src/delivery/cod/upi-qr.adapter.ts`)

- COD remains off by default (`DELIVERY_COD_ENABLED=false`, D7).
- `DELIVERY_UPI_QR_PROVIDER=http` (alias `provider`) selects `HttpUpiQrAdapter` when `DELIVERY_UPI_QR_BASE_URL` + `DELIVERY_UPI_QR_API_KEY` validate; production requires an `https:` base URL and non-placeholder API key. Optional `DELIVERY_UPI_QR_TIMEOUT_MS` (default 15000, clamp 1000-60000).
- `createQr`: `POST {base}/upi/qr` with Bearer auth, company/job/amount paise/currency/reference/expiry and `x-idempotency-key`; validates response `qrId`, `upiUri`/`qrPayload`, exact amount, INR and valid `expiresAt`, returns `live:true`, `devMode:false`, `DELIVERY_LIVE_UPI_DISCLOSURE`. `verifyPayment`: `POST {base}/upi/verify` with `upiRef`/amount/optional `qrId`; validates boolean `verified`, rejects amount/ref mismatch with 503 `UPI_QR_UNAVAILABLE` reason `AMOUNT_MISMATCH`/`UPI_REF_MISMATCH`, returns provider/paidAt. HTTP/network/timeout/invalid responses fail closed with 503 `UPI_QR_UNAVAILABLE` and no COD mutation.
- Defaults: `dev` remains deterministic fixture only outside production; production default/unknown provider or invalid credentials still resolves `UnavailableUpiQrAdapter` (503 `UPI_QR_UNAVAILABLE`). COD service stores `qrProvider`/`upiProvider`, `devMode`, `live` and disclosure on collections and audits without raw provider secrets.
- `DELIVERY_COD_REMITTANCE_OWNER` (non-placeholder) is required by payments readiness in production when COD is enabled; the reference is not owner sign-off.

### Live HTTP rider payout adapter + destination onboarding

- `src/delivery/finance/rider-payout.adapter.ts`: `DELIVERY_PAYOUT_PROVIDER=http` (alias `provider`) selects `HttpRiderPayoutAdapter` when `DELIVERY_PAYOUT_BASE_URL` + `DELIVERY_PAYOUT_API_KEY` validate; production requires `https:` + non-placeholder key. Optional `DELIVERY_PAYOUT_TIMEOUT_MS` (default 15000, clamp 1000-60000). Defaults/unknown/invalid `dev` in production still resolve `UnavailableRiderPayoutAdapter` (503 `PAYOUT_PROVIDER_UNAVAILABLE`) before any payout/ledger write.
- `createPayout`: `POST {base}/payouts` with Bearer auth, `x-idempotency-key` (`payout-batch:<companyId>:<batchId>`), INR paise total, per-rider items with decrypted destination details, dest masked snapshot, period and optional notes. Requires per-rider destination (`accountHolderName` + bank account/IFSC or UPI id; 400 `PAYOUT_DESTINATION_REQUIRED`), validates item amounts > 0, total equals item sum (`PAYOUT_TOTAL_MISMATCH`), `riderCount` equals item count (`PAYOUT_RIDER_COUNT_MISMATCH`), strict provider response reference/status, maps per-rider references (`itemReferences`), rejects failed/rejected/cancelled with 503 `PAYOUT_PROVIDER_REJECTED`, and fails closed on HTTP/network/timeout/invalid responses. Returns `live:true`, `devMode:false`, `DELIVERY_LIVE_PAYOUT_DISCLOSURE`.
- Rider payout destination onboarding:
  - `riders` schema additive `payoutDetails` (object) alongside existing `payoutMethod`/`payoutDestinationMasked`; raw bank account number, IFSC and UPI id are encrypted at rest with existing `FIELD_ENCRYPTION_KEY` AES-256-GCM (`enc:v1:...`) in `RiderProfileService.updateMe`. If the key is missing in production encryption throws rather than storing plaintext.
  - `PATCH /rider/me` accepts optional `payoutDestination` (`RiderPayoutDestinationDto`: `method: bank|upi`, `accountHolderName` 2-120, bank `accountNumber` 6-18 digits + `ifscCode` `^[A-Z]{4}0[A-Z0-9]{6}$`, UPI `upiId` local@domain). `rider-payout-destination.rules.ts` validates method-specific requirements, derives masked snapshot (`******<last4>` for bank, `<first2>***@<domain>` for UPI) and audits only `payoutMethod` + `payoutDestinationMasked`.
  - `GET /rider/me` adds masked `payoutMethod?`, `payoutDestinationMasked?`, `payoutDestinationOnboarded`; raw `payoutDetails` is never returned. Admin rider detail `finance` already exposes only masked `payoutMethod`/`payoutDestinationMasked` (tests assert raw `payoutDetails` does not leak).
  - `RiderPayoutService` builds per-rider adapter items using `payoutDestinationForProvider` + `decryptValue` (only for the outbound provider call); dev adapter remains a deterministic no-op for existing dev flows, while the HTTP adapter fails closed before persistence when any rider destination is missing/invalid.
- OpenAPI adds `RiderPayoutDestinationDto` schema + `RiderProfileUpdateDto.payoutDestination` + `RiderMeDto` payout masked fields -> **123 routes / 107 paths / 150 schemas** (was 149; frontend delivery types regenerated). Manifest unchanged **39 collections / 114 indexes / 153 ops**.

### Escrow-like reserves, reconciliation and finance/GST/escrow/refund evidence hooks

- Existing scheduled reconciliation jobs from Chunk 7.6 remain the finance reconciliation mechanism: `delivery-outbox-replay` (15m), `delivery-payout-reconcile` (60m), `delivery-cod-reconcile` (60m, skipped while COD disabled). No new API routes were added.
- Pure readiness rules `src/delivery/payments/delivery-payments-readiness.rules.ts`:
  - `reconcileGstInvoices(invoices)` verifies INR currency, non-negative base/tax/total, `gstPct` 0-100, `tax = round(base * gstPct / 100)` and `total = round(base + expectedTax)` to paise and returns per-invoice mismatch reasons.
  - `buildDeliveryPaymentsReadiness({ env, now, gstInvoices? })` reports checks for `delivery_enabled`, `payment_provider`, `payment_webhook_secret`, `refund_capability`, COD UPI/remittance owner (when enabled), `payout_provider`, `finance_signoff`, `finance_reconciliation`, `gst_approval`, `escrow_policy`, `refund_policy`, and optional `gst_invoice_integrity`. `externalEvidence` returns `financeSignoff`, `gstApproval`, `financeReconciliation`, `escrowPolicy`, `refundPolicy`, `codRemittanceOwner` booleans (refs presence only, never approval). `liveReady` requires live payment and **all** checks to pass (including provider/UPI/payout live readiness and invoice math when a sample is supplied); production reports required blockers and never fabricates references.
- Script `scripts/check-delivery-payments-readiness.js` (`npm run verify:delivery-payments -- [-- --json] [-- --require-live] [-- --gst-invoices=<json-file>] [-- --out=<json-file>]`): env-only plus optional GST invoice snapshot file (`[{ invoiceId, currency, baseAmount, gstPct, taxAmount, totalAmount }]` or `{ invoices: [...] }`) for evidence collection; `--out` writes the full JSON report. Exits 0 with warnings outside production unless `--require-live`; exits 1 in production unless all required checks + `liveReady` pass. For a non-live demo run with test-mode Razorpay keys, expect `ok:true, liveReady:false` outside production and blockers in production.

## 2. Environment additions

Added to `.env.example` / `docs/delivery/ENV-CHECKLIST.md`:

| Env var | Meaning |
|---|---|
| `DELIVERY_PAYMENT_PROVIDER=razorpay` | Selects the Razorpay REST adapter; production requires `rzp_live_*` + secrets; non-production accepts `rzp_test_*` test/demo keys with `live:false` (default `dev` remains deterministic no-op outside production only) |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` / `RAZORPAY_WEBHOOK_SECRET` | Shared Razorpay credentials; delivery adapter validates key prefix (`rzp_live_` in production) and non-placeholder secrets |
| `RAZORPAY_API_BASE` / `RAZORPAY_TIMEOUT_MS` | Shared REST base/timeout reused by delivery adapter |
| `DELIVERY_UPI_QR_PROVIDER` | `dev` (deterministic fixture outside production only; default) or `http`/`provider` (live generic HTTP adapter) |
| `DELIVERY_UPI_QR_BASE_URL` / `DELIVERY_UPI_QR_API_KEY` / `DELIVERY_UPI_QR_TIMEOUT_MS` | Live HTTP UPI QR provider config; production requires HTTPS + non-placeholder API key; invalid/missing fails closed 503 `UPI_QR_UNAVAILABLE` |
| `DELIVERY_PAYOUT_PROVIDER` | `dev` (deterministic no-op outside production only; default) or `http`/`provider` (live generic HTTP payout adapter) |
| `DELIVERY_PAYOUT_BASE_URL` / `DELIVERY_PAYOUT_API_KEY` / `DELIVERY_PAYOUT_TIMEOUT_MS` | Live HTTP payout provider config; production requires HTTPS + non-placeholder API key; invalid/missing fails closed 503 `PAYOUT_PROVIDER_UNAVAILABLE`; riders must onboard payout destinations first |
| `DELIVERY_FINANCE_SIGNOFF_REF` | Owner-supplied Finance sign-off reference checked by readiness report (reference only; never fabricated) |
| `DELIVERY_GST_APPROVAL_REF` | Owner-supplied GST approval reference checked by readiness report |
| `DELIVERY_FINANCE_RECON_REF` | Owner-supplied finance reconciliation evidence reference checked by readiness report |
| `DELIVERY_ESCROW_POLICY_REF` | Owner/Legal-supplied escrow/reserve policy sign-off reference checked by readiness report |
| `DELIVERY_REFUND_POLICY_REF` | Owner/Legal-supplied refund/dispute auto-refund policy sign-off reference checked by readiness report |
| `DELIVERY_COD_REMITTANCE_OWNER` | Remittance owner reference required in production when `DELIVERY_COD_ENABLED=true` |

## 3. Verification evidence

- Targeted Jest: `delivery-payments-live.spec.ts` + `delivery-live-channels.spec.ts` + `delivery-providers.spec.ts` + `rider-finance.spec.ts` + `rider-profile.spec.ts` + `rider-admin.spec.ts` + `delivery-cod.spec.ts` **7 suites / 73 tests passed** (includes HTTP UPI QR/payout adapter success/error/fail-closed tests, total/count mismatch rejection, encrypted payout destination onboarding, admin raw-detail non-leak, and readiness with test-mode/live providers + all external refs).
- Full delivery Jest: `npx jest --runInBand delivery` **57 suites / 580 tests passed** after the Chunk 8.3 extension (8.1 baseline was 56 / 569; 8.2 baseline 55 / 562).
- Backend `npm run build` / `npx tsc --noEmit`: exit 0; ESLint `--quiet` on all changed TS files exit 0 (0 errors).
- OpenAPI `npm run openapi:delivery:check`: **123 routes / 107 paths / 150 schemas**, lint 84 required routes OK, frontend delivery types regenerated.
- Migration `node scripts/delivery-migrations.js plan` / `rollback-check`: **39 collections / 114 indexes / 153 ops**, rollback OK.
- `verify:delivery-payments` non-production: `ok:true`, `liveReady:false`; `--gst-invoices` + `--out` verified with a local invoice sample; `NODE_ENV=production` exits **1** with honest blockers incl. escrow/refund policy refs (no live sign-off claimed).
- Razorpay test/demo verification is local/injected-fetch only in this repo; **no live Razorpay network call or real sandbox credential evidence exists yet**. Provider tests prove test-mode key acceptance outside production and rejection in production.
- Frontend `npx tsc --noEmit` exit 0; Vitest **49 files / 226 tests passed**; delivery Playwright **24/24 across 11 specs** passed (no frontend runtime edits in this chunk).

## 4. External blockers / go-live checklist (Track 8.1 closure)

These cannot be completed by code alone; **do not mark 8.1 DONE or claim live payment/COD/payout compliance until all are evidenced**:

- [ ] Razorpay account keys/secret + webhook secret provisioned in the deployment secret store; live key id `rzp_live_*` and registered webhook URL `/webhook/delivery/payment`.
- [ ] Real provider smoke/sandbox test evidence: order create, payment capture webhook with `X-Razorpay-Signature`, duplicate webhook idempotency, refund request/response, ledger/job posting and reconciliation report (IDs/evidence file under `backups/`). Non-production may use `rzp_test_*` for demo/sandbox validation, but it does not prove live-money behavior.
- [ ] Webhook secret rotation + verification in staging with real provider deliveries; no dev/test-key evidence substituted for production.
- [ ] COD: remittance owner assigned (`DELIVERY_COD_REMITTANCE_OWNER`), live UPI QR provider selected (`DELIVERY_UPI_QR_PROVIDER=http` + HTTPS endpoint/key), provider smoke/remittance reconciliation run evidence; decide whether COD stays off for launch (D7 default).
- [ ] Payouts: live payout provider selected (`DELIVERY_PAYOUT_PROVIDER=http` + HTTPS endpoint/key), rider bank/UPI destination/fund-account onboarding verified for pilot riders, provider payout confirmation/webhook/reconciliation evidence.
- [ ] Finance reconciliation evidence attached (`DELIVERY_FINANCE_RECON_REF`) from actual order/payment/refund/COD/payout runs, reviewed by Finance.
- [ ] Finance sign-off (`DELIVERY_FINANCE_SIGNOFF_REF`) and GST approval (`DELIVERY_GST_APPROVAL_REF`); GST invoice sample reconciled with `reconcileGstInvoices` via `verify:delivery-payments --gst-invoices=<file>`.
- [ ] Escrow/reserve policy (`DELIVERY_ESCROW_POLICY_REF`) and refund/dispute auto-refund policy (`DELIVERY_REFUND_POLICY_REF`) approved before wiring admin refund execution/dispute auto-refund beyond the adapter contract.
- [ ] Legal/insurance/contractor terms (D3/D8) and remaining Track 8.2-8.7 items remain open.
