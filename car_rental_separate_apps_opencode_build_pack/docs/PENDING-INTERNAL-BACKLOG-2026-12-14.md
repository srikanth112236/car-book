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
| M12 | Customer success: health, churn, lifecycle | **Fixed 14 Dec** | Health score + daily snapshots, churn reason capture, at-risk/win-back audience, lifecycle campaign dispatch, admin queue, dashboard card | — |
| M14 | Contract lifecycle | **Fixed 14 Dec** | Renewal reminder sweep + dedupe, contract timeline, linked invoices, SLA-credit preview/issue via credit notes, timeline UI | Outbound reminder email remains provider-gated |
| M8 | DPDP operations (admin side) | **Fixed 14 Dec, destructive retention 15 Dec** | Admin DSAR queue with SLA/owner/DPO, legal hold, erasure execution + audit, retention preview/runs; tenant-owner sign-off (typed DELETE, 90-day expiry, revocable, audited) enables automated destructive deletion of expired non-legal-hold media by the daily scheduler, bounded per run (`docs/PRIVACY-RETENTION-DELETION-2026-12-15.md`) | Live Azure Blob lifecycle/WORM and per-item restore remain external |
| B12/C6 | Inspection templates | **Fixed 14 Dec** | Full edit, required-item flags, class binding, version publish/supersede flow and historical versions | — |
| C4 | Renewal tasks | **Fixed 14 Dec** | Owner assignment, status and due-date editing from the Compliance Center queue | — |
| - | Preventive maintenance scheduler | **Fixed 14 Dec** | Daily scheduler generates due work orders with plan/status dedupe and an audit row | — |
| - | API-key rotation / grace period | **Fixed 14 Dec** | Rotate endpoint with 1–168h grace, old key expiry enforced on authenticate, UI shows the expiry and returns the new secret once | — |
| - | Notification module completion | **Fixed 15 Dec (N1–N6 complete)** | **N1:** single notification event catalogue, whitelist drift fixed, support/partner/broadcast migrated to `NotificationsService`, subscription/CaaS and campaign email fixes, unique idempotency index, targeted realtime emit (`docs/NOTIFICATION-N1-2026-12-15.md`). **N2:** versioned `NotificationTemplate` engine (tenant override → platform default → built-in), safe variable/HTML/deep-link rendering, seeded defaults, SuperAdmin + tenant template APIs/UI with preview/test/publish/restore/reset/versions and audit logging (`docs/NOTIFICATION-N2-2026-12-15.md`). **N3:** channel-aware audience routing/fan-out across in-app/email/SMS/WhatsApp/Web Push with provider/destination gating, shared user/customer preference engine (channel opt-outs, category×channel matrix, marketing/transactional consent, digest mode, timezone quiet hours, protected events), preference APIs/UI matrix for staff and portal, Web Push delivery for all events, DLT/WhatsApp template metadata (`docs/NOTIFICATION-N3-2026-12-15.md`). **N4:** targeted `notification:new`/`notification:read`/`read_all`/`cleared` Socket.IO events with unread counts, in-app feed search/category filters and fixed unread counts, upgraded live notification centre page, popover and customer portal realtime read sync (`docs/NOTIFICATION-N4-2026-12-15.md`). **N5:** subscription lifecycle moved to event-driven delivery, new booking reminder/invoice overdue/subscription renewal/contract renewal/maintenance due/incident SLA/reward expiry events, scheduled jobs for booking reminders, overdue invoices, CaaS renewals, reward expiry, plus event publishing for maintenance work orders/incident SLA/enterprise contract renewals (`docs/NOTIFICATION-N5-2026-12-15.md`). **N6:** tenant and SuperAdmin delivery analytics/operations APIs, safety-hardened retry + audit, retention pruning scheduler/indexes, notification operations consoles with channel metrics, trend chart, failure triage and filtered delivery log (`docs/NOTIFICATION-N6-2026-12-15.md`) | Complete — future provider integrations (live SMS/WhatsApp/email credentials, KYC/DL/RC verification) remain external AWS/credential-gated |
| - | Live messaging credentials and receipts | **Fixed 15 Dec** | Tenant-managed encrypted email/SMS/WhatsApp credentials, DLT entity/sender/template fields and sender verification, per-channel test send, tenant-scoped provider resolution with env fallback, signed delivery receipts (Twilio/Meta/Resend/generic) with monotonic status updates and de-duplication, platform Web Push VAPID generation/storage and device subscription UI (`docs/LIVE-MESSAGING-2026-12-15.md`) | Live provider credentials, TRAI/Meta approvals and real APNs/FCM delivery remain external |
| - | Meta lead ads OAuth and retrieval | **Fixed 15 Dec** | Server-side Facebook OAuth with signed state and encrypted Page tokens, short-lived OAuth session hand-off, Page/Form mapping with Graph verification and leadgen webhook subscription, sanitized field mapping, Page-token lead retrieval with env fallback, manual sync, lead-event list/retry and 15-minute retry job, `/admin/meta` console (`docs/META-LEADS-2026-12-15.md`) | Live Meta app credentials/approved `leads_retrieval` app remain owner-supplied |
| - | Telematics OEM/TLS/MQTT and live immobilizer | **Fixed 15 Dec** | OEM/TLS/MQTT adapter (mTLS listener with certificate fingerprint mapping, bundled MQTT 3.1.1 client with TLS/credentials/reconnect, payload normalisation), encrypted device signing secrets, signed command dispatch via webhook/OEM-mTLS/MQTT, confirmation/reason/moving-vehicle safety interlocks, device acknowledgement and command history in the telematics console (`docs/TELEMATICS-ADAPTER-2026-12-15.md`) | Live OEM certificates, broker credentials and command endpoints remain owner-supplied |
| - | Fleet profile per business | **Fixed 15 Dec** | Tenant `enabledAssetClasses`, onboarding/settings selection, filtered screens, server enforcement, branch narrowing, all-10 inspection/compliance seeds (Phase 1); per-class readiness API, one-click rule seeding (compliance, inspection, driver rule), rate-card gate, asset-class detail checklist and dashboard readiness widget (Phase 2); class-fit dispatch guards (seats/tonnage/payload/lifting/site), meter-aware handover with engine-hour support and usage settlement, class operations report (`docs/FLEET-PROFILE-PHASE3-2026-12-15.md`) | Custom asset classes remain future work |
| B11 | Multi-leg / relay bookings | **Fixed 15 Dec (Phase 1)** | Product decisions confirmed and implemented: chauffeured intercity relay only; one parent booking/child legs with one invoice; configured relay hubs with transfer buffer, scheduled handoff, per-leg QR handover and signed per-leg tracking tokens/expiry; leg-level escalation and replacement/rebook without cancelling the journey; leg vehicle/driver assignment with availability/compliance checks, rollup status, per-leg settlement tracking, journey cancellation fan-out, notification events/templates, audit, admin Relay Dispatch + booking panel, customer portal panel and public leg tracking page (`docs/B11-RELAY-2026-12-15.md`) | Complete for chauffeured Phase 1 — self-drive relay deferred; live payout/telematics providers remain external |

---

## 4. P2 — operational / hardening (sequence after P1)

| ID | Item | Current state | Missing | Est. |
|---|---|---|---|---|
| M11 | Tenant cost governance | **Fixed 14 Dec** | Cost tags, cost centre, monthly budget, alert threshold, live usage metering, daily snapshots, anomaly/quota alerts and platform cost page | — |
| - | Accounting export | **Fixed 14 Dec** | Provider-ready Tally/Zoho/generic journal rows and CSV from invoices, payments and expenses, with preview UI | — |
| - | Payroll disbursement | **Seam fixed 14 Dec** | Provider-neutral payout gateway (local dev / generic-http prod), idempotent payout status/reference, send-payout UI | Live bank/payroll provider credentials and settlement reconciliation remain provider-gated |
| - | Insurance claims completion | **Fixed 14 Dec** | Surveyor/settlement fields, settled amount, dedicated `insurancesettlements` recovery ledger (idempotent by claim) and a settle action | — |
| - | Review moderation UI | **Fixed 14 Dec** | Admin queue with publish/reject, staff response, driver-dispute resolution; only published reviews reach drivers | — |
| - | Full UI translation + FX | **Fixed 15 Dec** | English + Hindi runtime translation across public/customer/driver/staff/admin/SuperAdmin surfaces, per-browser language/display-currency controls, tenant default language/display currency settings, platform-managed daily FX rates with INR pivot and indicative fallback, public rate/convert APIs, SuperAdmin FX & Currency Desk, audit trail, and settlement/payment currency isolation. Display-only FX; online charging remains INR-only (`docs/TRANSLATION-FX-2026-12-15.md`) | Complete for display-only FX + English/Hindi; multi-currency ledger/provider settlement remains future work |
| - | Mobile app parity | Expo app: login, trips list, profile only | **Owner-scoped** — see `docs/PHASE-F-DECISIONS.md`; full parity is a separate 4–6 week track, not a hardening slice | 4-6 w |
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
| Meta | Signed webhook receiver + lead event store | Server-side OAuth, encrypted Page tokens, Page/Form mapping, lead retrieval, field mapping, sync/retry and admin console implemented (`docs/META-LEADS-2026-12-15.md`) | Live Meta app credentials/approval remain owner-supplied |
| Telematics | Webhook ingestion, devices, positions, geofences, alerts, commands | OEM/TLS/MQTT adapter, signed live immobilizer dispatch/ack and safety interlocks implemented (`docs/TELEMATICS-ADAPTER-2026-12-15.md`) | Live OEM certificates, broker credentials and command endpoints remain owner-supplied |
| Infra | Azure Blob provider, AV, retention | Live Blob + WORM + lifecycle; Atlas PITR/DR; APM/on-call |
