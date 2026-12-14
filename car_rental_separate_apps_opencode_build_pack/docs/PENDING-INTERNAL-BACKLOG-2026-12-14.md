# Internal pending backlog — excluding KYC / DL / RC and live API integrations

Date: 14 Dec 2026

Scope: what is still open **inside the product** (DB → API → frontend → jobs → tests)
before the provider/integration track starts. KYC, DL, RC verification and live
provider integrations are deliberately excluded here; they are listed in the last
section so the boundary is explicit.

Source of truth: this file supersedes the “remaining” columns in the 20 Nov gap
documents for the items below. Those documents are still useful as history and
for externally blocked work, but several rows are stale (see I5).

---

## 1. Snapshot

### Closed code-side (do not re-open)

- Sync register **S1–S16**: all 16 rows fixed code-side (see
  `SYNC-GAPS-S1-S16-STATUS-2026-11-20.md`, re-verified 14 Dec).
- **P0 non-external 1–7**: allocation ledger, entitlements, OpenAPI contract,
  HttpOnly auth, outbox worker, daily reconciliation, unified catalogue.
- **P1 fixed set**: M15 webhook retry/history, B15 no-show penalty, B16
  overbooking/waitlist, B17 recurring series, C7 incident SLA, SUB11 revenue
  snapshots.
- **P0 portal truth** (22 Nov) and **P2 portal differentiation** (22 Nov):
  saved drivers/vehicles, rebook, chat, evidence timeline, route plan, PWA,
  analytics.
- Verification baseline: backend **62 suites / 267 tests**, frontend **42
  tests**, desktop Playwright **136/136**, builds/lints green.
- Working tree clean at `dbddf79`.

### Still open

There is **no open P0 code-side item**. The rest is P1/P2 product completeness,
a handful of truth/consistency defects, and release/operational evidence.

---

## 2. Issues found in this audit — fix first

These are concrete defects or misleading states, not new features. They are
cheap and should be cleared before feature work so the next register is built on
truth.

| ID | Issue | Where | Impact | Fix | Est. |
|---|---|---|---|---|---|
| I1 | Staff profile edit is **localStorage-only** while the toast says “saved permanently” | `car-rental-frontend/src/features/auth/pages/ProfilePage.tsx` `handleSaveAdmin` | Staff name/phone/hub details are lost on another browser/device; driver save silently falls back to local cache on API error | Add `PATCH /users/me` (or `PATCH /auth/me`) with self-only validation, wire the page, remove the local write, surface API errors | 0.5 d |
| I2 | Tenant **offer writes do not refresh the catalogue** | `car-rental-backend/src/finance/finance.service.ts` `createOffer`, `setOfferStatus` | Public `/public/offers` can lag up to 10 min after an admin edit; the e2e masks it by calling `/catalogue/rebuild` explicitly | Inject `CatalogueProjectionService`, refresh after create/status change, and assert the public read **without** a manual rebuild | 0.5 d |
| I3 | Staff **notification preference toggles are cosmetic** | `ProfilePage.tsx` `admin_notify` tab (`defaultChecked`, saved to localStorage only) | UI claims to control WhatsApp/email alerts but nothing reads it; ops can believe alerts are off when they are on | Persist to user/notification settings and apply in `NotificationsService`, or remove the tab | 0.5 d |
| I4 | **Trial copy is hardcoded** (`₹11` token fee, 7-day duration) instead of reading the trial config | `AdminSaaSBillingPage.tsx`, `TrialActivationBanner.tsx`, `OnboardingWizardModal.tsx` | Copy drifts from the configured fee/duration; SUB10 is still partial | Render duration/fee from the trial config endpoint in all three places | 0.5 d |
| I5 | **Status docs conflict** (20 Nov registers vs 14 Dec closures; `REMAINING-CAVEATS` still says offline Retry/Discard is missing, but `OfflineQueuePage` has both) | root `*-STATUS-2026-11-20.md`, `docs/REMAINING-CAVEATS.md` | Next-week planning can pick up already-fixed items or miss real ones | Keep this file as the live register; mark the 20 Nov files “historical”; fix stale caveats | 0.5 d |
| I6 | **No release tag / rollback evidence** (M9) | git | “Fixed” cannot be tied to a reproducible build | After the next full green run: tag `v0.1.0-pilot`, record deploy/rollback command and commit SHA | 0.5 d |
| I7 | Admin catalogue read hides inactive projections | `CatalogueProjectionService.list()` defaults `active=true` | SuperAdmin Catalogue UI cannot inspect inactive/expired rows | Allow `active=all` for platform admins only | 0.25 d |

### Status — 14 Dec 2026

I1–I7 are **fixed** in Phase A (`docs/PHASE-11A-TRUTH-RELEASE-2026-12-14.md`):
server-side self profile, awaited catalogue refresh on plan/CaaS/offer writes,
persisted user notification preferences honoured by delivery, config-driven
trial copy, consolidated docs, pilot tag and rollback record, and the platform
`active=all` catalogue view. Evidence: backend **64 suites / 278 tests**,
frontend **13 files / 45 tests**, desktop Playwright **139/139**.

---

## 3. P1 — product completeness (internal, no provider needed)

| ID | Item | Current state (verified) | What is missing | Est. |
|---|---|---|---|---|
| M12 | Customer success: health, churn, lifecycle | Dashboard has trial conversion/churn counts only | Health-score service (usage, revenue, recency, support, payment), churn reason capture, at-risk/win-back audience + campaign trigger, admin queue UI, snapshot collection, tests | 3–4 d |
| M14 | Contract lifecycle | Enterprise contract schema has `renewalReminderDays` / `slaCreditINR`; renew/terminate/history exist | Renewal reminder job + timeline, linked invoices, automated SLA-credit calculation from downtime, reminder UI | 2–3 d |
| M8 | DPDP operations (admin side) | Customer export/erasure/rectification request API and portal list exist | Admin DSAR queue with SLA/owner/DPO, retention job with dry-run + legal hold, erasure execution audit, tests | 3–5 d |
| B12/C6 | Inspection templates | Class templates, required-item enforcement, list/seed UI exist | Full template editor (items, required, class binding), version publish/supersede flow | 2–3 d |
| C4 | Renewal tasks | Scheduled generation/escalation + owner/due fields exist | Owner assignment form and escalation view in Compliance Center | 0.5–1 d |
| — | Preventive maintenance scheduler | `generateDueWorkOrders` API exists, dedupe exists | Daily scheduled job that calls it per company (currently manual) | 1 d |
| — | API-key rotation / grace period | Scoped keys, usage telemetry, revoke-and-recreate | Rotate endpoint + grace window (old+new valid until cutover) + UI | 1 d |
| B11 | Multi-leg / relay bookings | Single-leg tracking, multi-stop **route plan** (not legs) | Leg/relay model, transitions, per-leg tracking token, dispatch UI. **Product decision required first** | 5–8 d |

---

## 4. P2 — operational / hardening (sequence after P1)

| ID | Item | Current state | Missing | Est. |
|---|---|---|---|---|
| M11 | Tenant cost governance | — | Cost tags per tenant/branch, metering, budgets, anomaly alerts, admin card | 3–5 d |
| — | Accounting export | — | Tally/Zoho/ERP ledger export, mapping, reconciliation report | 4–6 d |
| — | Payroll disbursement | Payroll ledger, allowance claims, approval, `paid` reference | Bank/payout provider execution, payslip accounting, reconciliation (provider-gated) | 3–5 d |
| — | Insurance claims completion | Claim CRUD, surveyor/settlement fields | Surveyor assignment, document pack, settlement posting to finance, notification timeline | 2–3 d |
| — | Review moderation UI | Review schema has `pending/published/rejected`, staff response, driver dispute | Admin moderation queue and dispute view | 1–2 d |
| — | Full UI translation + FX | Locale resolver, money formatting, i18n scaffold, INR-only payments | Page/string translation, FX conversion policy. **Owner decision required** | 2–3 w |
| — | Mobile app parity | Expo app: login, trips list, profile only | Booking, payment, KYC/handover, chat, notifications, offline; store release (EAS account) | 4–6 w |
| M9 | Release discipline | `release:check` script | Tag, protected main, CI deploy evidence, rollback drill | 1 d + ops |

---

## 5. Next week plan (5 working days)

Recommended scope: clear the audit issues, then two P1 lifecycle gaps, then one
compliance/ops gap. Keep multi-leg, mobile and translation out of this week.

### Day 1 — truth and release hygiene

- I1 self-profile persistence (`PATCH /users/me` + UI, remove local write).
- I2 offer write → catalogue refresh + e2e without manual rebuild.
- I3/I4 notification toggles and trial copy.
- I5/I7 doc/register cleanup and admin catalogue inactive view.
- **Exit:** backend/frontend builds green; targeted e2e green; no local-only
  profile write left; tag candidate identified.

### Day 2–3 — M12 customer success

- Health-score service + snapshot collection.
- Churn reason capture on cancel/expire; at-risk/win-back audiences.
- Admin health/churn queue; campaign trigger uses existing campaigns service.
- **Exit:** unit tests for score bands/churn reasons; e2e proves an at-risk
  customer appears once and a campaign can be previewed; dashboard card.

### Day 4 — M14 contract lifecycle

- Renewal reminder job (uses `renewalReminderDays`), linked invoices, SLA-credit
  calculator from incident downtime.
- Contract timeline UI.
- **Exit:** scheduler test + contract e2e; no duplicate reminders; credit note
  posts through the existing finance path.

### Day 5 — M8 DPDP admin operations (first slice)

- Admin DSAR queue (list, owner/DPO, SLA clock, status transitions).
- Retention job dry-run + legal hold; erasure execution writes audit.
- **Exit:** e2e proves a DSAR moves requested → in-progress → completed with an
  audit row; retention dry-run does not delete.

### Day 5 close-out

- Full `npx jest --runInBand`, frontend tests, desktop Playwright, builds/lints.
- Update this register + `SYNC-*` closure row.
- Tag `v0.1.0-pilot`; record rollback SHA/command.

### If the week must be shorter

Minimum before the integration track: **Day 1 + I6**. M12/M14/M8 can slip one
week without blocking provider work; B11 and mobile cannot be done in the same
week.

---

## 6. Done criteria

- No P0 code-side item open.
- Every item above is either closed with tests or explicitly deferred with an
  owner decision.
- Public and admin reads consume the projection/API; no local-only “saved”
  state remains.
- `npm run build`, `npm test`, `npm run lint` green in both apps.
- Desktop Playwright 100% and the targeted specs for the changed areas green.
- Tag + rollback evidence recorded.

---

## 7. Excluded: KYC / DL / RC and API integrations (next track)

Listed only to mark the boundary; these are **not** part of this week’s scope.

| Track | What exists today | What the integration track must add |
|---|---|---|
| Customer KYC | PAN/Aadhaar/selfie upload, encrypted at rest, manual review via inspections/approvals | Structured KYC record + status/expiry, PAN/Aadhaar verification or DigiLocker, liveness, hard pickup gate, review queue |
| DL | Driver licence number/class/expiry + doc + manual review; dispatch blocks expired DL | Customer/self-drive DL capture, Sarathi/Parivahan verification, age/validity check at booking, expiry reminders |
| RC | Vehicle `registrationNumber` + compliance document ledger (`rc`, insurance, PUC, fitness, permit) with version/hash/status; dispatch gate | VAHAN verification, owner/RC–master reconciliation, stolen/blacklist/challan checks, transfer handling |
| Payments | Razorpay order/checkout/verify/webhook/refund, test mode; simulated refund e2e | Live keys, settlement reconciliation, mandates/auto-renew, live refund acceptance |
| E-sign | Provider-neutral gateway + local demo (refused in production) | Live Aadhaar/OTP vendor, legal template approval, archive |
| GST/IRP | GST invoice + reconciliation UI | IRP e-invoice/e-way/GSTR-3B adapter and credentials |
| Messaging | Email/SMS/WhatsApp/push adapters + provider readiness | Live accounts, DLT/sender verification, retries/receipts |
| Meta | Signed webhook receiver + lead event store | Graph lead retrieval, OAuth, page/form mapping |
| Telematics | Webhook ingestion, devices, positions, geofences, alerts, commands | OEM/TLS/MQTT adapter, live immobilizer controls |
| Infra | Azure Blob provider, AV, retention | Live Blob + WORM + lifecycle; Atlas PITR/DR; APM/on-call |
