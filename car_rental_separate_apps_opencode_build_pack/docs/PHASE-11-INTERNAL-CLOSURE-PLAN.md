# Internal closure plan — phases A–F

Date: 14 Dec 2026

Goal: finish every internal (no-provider) item in
`docs/PENDING-INTERNAL-BACKLOG-2026-12-14.md` before the KYC/DL/RC and live API
integration track. Each phase ends with code, tests, updated docs and a commit;
a phase is not “done” because a screen exists.

Rules:

- One concern per phase; no provider credentials required.
- Every new endpoint has tenant scope + permission + a test.
- Every schema change gets a backfill note when existing rows are affected.
- No client-authoritative money, role, status or identity value.
- Every phase ends with `build`, `lint`, backend tests, frontend tests and the
  targeted Playwright specs green.

---

## Phase map

| Phase | Duration | Scope | Exit evidence |
|---|---|---|---|
| **A** | 2–3 d | Truth & release hygiene: I1–I7 | **DONE 14 Dec** — self-profile persisted; offer/catalogue refresh; real notification prefs; trial copy from config; docs consolidated; admin inactive catalogue; tag |
| **B** | 3–4 d | M12 customer success | Health score + churn reasons + lifecycle campaigns + admin queue, with tests |
| **C** | 2–3 d | M14 contract lifecycle | Reminder job, linked invoices, SLA-credit calc, timeline, tests |
| **D** | 4–5 d | M8 DPDP + C4 + B12/C6 | DSAR queue/SLA/DPO, retention dry-run/legal hold, renewal owner UI, template editor/version publish |
| **E** | 3–4 d | Fleet/finance ops | Preventive-maintenance job, insurance settlement posting, review moderation, API-key rotation |
| **F** | 10–15 d | P2 hardening | M11 cost tags/metering, accounting export, payroll payout seam, translation/FX decision, mobile parity, final release |

Multi-leg/relay (B11) is a separate product decision inside Phase F, not a
hidden item in another phase.

---

## Phase A — truth and release hygiene

**Status: DONE 14 Dec 2026.** Evidence and file list:
`docs/PHASE-11A-TRUTH-RELEASE-2026-12-14.md`.

### A1. Self-profile is server truth (I1)

- `PATCH /users/me` with name, phone, avatar, designation, department and
  notification preferences; self-only, no role/branch/company/status changes.
- `GET /auth/me` remains the read path; frontend stops writing profile data to
  localStorage and stops inventing driver/admin fallback values.
- Driver profile save only reports success after the API accepts it.

Tests:
- Unit: self update rejects role/branch/status/company fields; unknown prefs
  ignored; name/phone validated.
- E2E: change name → reload → `/auth/me` returns the new name; a second browser
  session sees it.
- UI: profile save shows an error when the API fails (no false success toast).

### A2. Catalogue refresh on every catalogue write (I2)

- Inject `CatalogueProjectionService` into finance; rebuild after offer create
  and status change, awaited but failure-tolerant.
- Content plan/CaaS writes also await the scoped rebuild so read-after-write is
  deterministic.
- Remove the manual `/catalogue/rebuild` calls from `api-catalogue` e2e.

Tests:
- Unit: finance offer create/status calls `rebuild(companyId)`.
- E2E: public offer appears/disappears immediately after create/status change
  without a manual rebuild; same for pricing and CaaS.

### A3. Real notification preferences (I3)

- `notificationPreferences` on `User` (in-app/email/SMS/WhatsApp/push/marketing/
  digest booleans).
- `NotificationsService` refuses a user-targeted channel when that user opted
  out; approval email sends now carry `userId` so the preference applies.
- Profile UI persists the toggles and reflects the saved state.

Tests:
- Unit: opted-out email is skipped, in-app is still allowed, defaults are on.
- E2E/API: save prefs → read back → channel send is suppressed.

### A4. Trial copy from config (I4)

- One `useTrialConfig()` hook; billing page and onboarding wizard render
  duration/fee from `/saas/trial-config`.
- No hardcoded `₹11` / `7-Day` copy remains in trial activation surfaces.

Tests:
- Frontend unit for the hook fallback.
- UI smoke: trial banner renders the configured values.

### A5. Admin catalogue inactive view (I7)

- `GET /catalogue?active=all` allowed for platform superadmins only; tenant
  callers still see active rows.
- SuperAdmin Catalogue page adds an “include inactive” toggle.

Tests:
- Unit: `active=all` accepted for platform, rejected/ignored for tenant.
- UI: toggle reveals an inactive/expired projected row.

### A6. Docs and release (I5/I6)

- Keep one live register; mark the 20 Nov files historical.
- After the full green run: annotated tag `v0.1.0-pilot`, record commit SHA and
  rollback command in `docs/RELEASE-ROLLBACK.md`.

Exit: no local-only “saved” state; offer/plan/CaaS edits visible immediately;
preferences truthful; trial copy config-driven; catalogue inspectable; tag and
rollback recorded.

---

## Phase B — M12 customer success

**Status: DONE 14 Dec 2026.** Evidence:
`docs/PHASE-11B-CUSTOMER-SUCCESS-2026-12-14.md`.

- `CustomerSuccessService`: score from recency, completed trips, spend, payment
  behaviour, support load and review rating; one daily snapshot per customer.
- `churnReason` capture on cancellation/expiry with an enum + free text.
- At-risk / win-back audience resolver; campaign trigger reuses
  `CampaignsService` and honours notification preferences.
- Admin Customer Success queue: health band, reason, last touch, action.
- Dashboard card: healthy / watch / at-risk counts.

Tests:
- Unit: score bands, missing-data defaults, churn reason validation, audience
  dedupe, snapshot upsert.
- E2E: at-risk customer appears once; churn → win-back audience; invalid reason
  rejected; UI renders the queue.
- Scheduler: daily `customer-health` job uses the same idempotent upsert.

---

## Phase C — M14 contract lifecycle

**Status: DONE 14 Dec 2026.** Evidence:
`docs/PHASE-11C-CONTRACT-LIFECYCLE-2026-12-14.md`.

- Renewal reminder job from `renewalReminderDays`; dedupe per contract/day.
- Linked invoice ids on the contract; contract timeline (renew, reminder,
  credit).
- SLA-credit calculator from incident downtime and contract value; issue
  through the existing credit-note path.
- SuperAdmin contract page shows reminder timeline and linked invoices.

Tests:
- Unit: reminder window, dedupe, credit rounding/cap, issue-once guard.
- E2E: contract → reminder row → zero-credit refusal; UI timeline.
- Scheduler parity includes the new job.

---

## Phase D — compliance operations

**Status: DONE 14 Dec 2026.** Evidence:
`docs/PHASE-11D-COMPLIANCE-OPS-2026-12-14.md`.

### M8 DPDP

- Admin DSAR queue: type, customer, owner/DPO, SLA clock, status transitions.
- Retention job: dry-run report, legal-hold exclusion, erasure execution with
  audit; no hard delete before sign-off.
- Customer portal shows request status/SLA.

Tests: unit for SLA/legal hold; e2e requested → in-progress → completed with
audit; dry-run makes no destructive change.

### C4 renewal tasks

- Owner assignment form, due-date edit, escalation view in Compliance Center.

### B12/C6 inspection templates

- Template editor (items, required flag, class binding, version).
- Publish creates a new version; approved handovers keep the old version.
- Seed defaults per asset class.

Tests: unit for versioning/required enforcement; e2e publish → new active version,
old version retained as historical.

---

## Phase E — fleet and finance operations

**Status: DONE 14 Dec 2026.** Evidence:
`docs/PHASE-11E-FLEET-FINANCE-OPS-2026-12-14.md`.

- Preventive maintenance: daily scheduler calls `generateDueWorkOrders` per
  company with dedupe; test that re-running creates no duplicate work order.
- Insurance claims: surveyor assignment, document pack, settlement posting
  (approved amount) to finance + audit; test settlement is idempotent.
- Review moderation: pending/published/rejected queue with staff response and
  driver-dispute view; test only moderated reviews are public.
- API-key rotation: rotate endpoint with grace window, old key valid until
  cutover, UI shows the window; test overlap and expiry.

---

## Phase F — P2 hardening and release

**Status: code-side DONE 14 Dec 2026; owner-gated items remain.**
Evidence: `docs/PHASE-11F-HARDENING-2026-12-14.md`.
Decisions: `docs/PHASE-F-DECISIONS.md`.

- M11 cost tags/metering/budgets/anomaly alerts + admin card.
- Accounting export (Tally/Zoho/ERP CSV/JSON mapping + reconciliation report).
- Payroll payout seam (provider adapter + idempotent payout status) — live bank
  execution remains provider-gated.
- Translation/FX: owner decision; if approved, string extraction + FX policy.
- Mobile parity: booking, payment status, handover/KYC upload, chat,
  notifications, offline queue; EAS account/store release is external.
- Final release: full evidence, tag, rollback drill, on-call/dashboards.

---

## Test matrix per phase

| Layer | Command |
|---|---|
| Backend unit | `npx jest --runInBand` |
| Backend lint/build | `npm run lint`, `npm run build` |
| Frontend unit/typecheck | `npm test -- --run`, `npx tsc --noEmit` |
| Frontend lint/build | `npm run lint`, `npm run build` |
| Targeted e2e | `npx playwright test <spec> --project=desktop-chrome` |
| Full e2e | `npx playwright test --project=desktop-chrome` |
| Invariants | `node scripts/check-allocation-invariants.js` |

---

## Deliberately excluded

KYC/DL/RC verification and live providers (Razorpay live, e-sign, IRP, Meta,
email/SMS/WhatsApp/push, telematics OEM, Azure/WORM, Atlas/DR, load/soak, legal,
UAT) stay in the next track and are not counted as fixed by this plan.
