# On-Call Runbook, Escalation & Rota Template (Track 8.7)

Date: 20 Dec 2026
Status: **DRAFT / UNSIGNED — TEMPLATE ONLY. No rota is staffed and no paging integration exists yet.**
`DELIVERY_ONCALL_RUNBOOK_REF` and `ONCALL_ROTA_REF` must stay empty until owners are named, paging is configured,
a rota is published and an acknowledged test alert is evidenced.

## 1. Roles & escalation

| Level | Role | Responsibility | Primary contact (to fill) | Backup (to fill) |
|---|---|---|---|---|
| L1 | Delivery Ops on-call | Triage dashboards/inbox, customer/rider support, safe mitigations (pause dispatch/promos), incident log | ____________________ | ____________________ |
| L2 | Backend/Platform engineer | API, MongoDB, Redis/BullMQ, realtime, deploys/rollback, provider config | ____________________ | ____________________ |
| L3 | Payments/Finance on-call | Payment webhook/settlement/refund/payout/COD reconciliation | ____________________ | ____________________ |
| L4 | Security/Privacy incident lead | Suspected breach, tenant isolation/data exposure, DPDP/legal notification decision | ____________________ | ____________________ |
| IC | Incident Commander | Declares severity, coordinates comms, owns timeline and go/no-go for restore/rollback | ____________________ | ____________________ |
| Exec | Founder/CTO | Business/comms/regulatory decisions, customer/data-principal notification | ____________________ | ____________________ |

Paging/escalation ladder (replace with real tool/schedule before launch):

`Alert -> L1 (ack ≤5 min, P1) -> L2 (≤10 min) -> IC + L3/L4 as relevant (≤15 min) -> Exec (≤30 min for P1)`

## 2. Severity matrix

| Sev | Examples | Response | Comms cadence |
|---|---|---|---|
| P1 | Delivery booking/payment/dispatch down; data breach/exposure; cannot process handover proof/OTP globally; production data loss/corruption | Immediate page; IC in ≤10 min; incident bridge | Status update every 15–30 min; post-incident review ≤48h |
| P2 | One city/zone/track degraded; provider push/OTP/KYC outage with fallback; realtime reconnect issues for many users; payout batch failure | Page on-call; fix within target SLO | Update every 60 min |
| P3 | Single rider/customer issue, non-urgent bank/payout reconciliation variance, cosmetic UI bug, low queue latency | Ticket/next business day | As needed |

## 3. Alert runbooks (minimum)

### A. API 5xx / latency / instance down
- Check LB/instance health, recent deploy/env/secret change, MongoDB/Redis connectivity, provider errors.
- Roll back last deploy if correlated (see `ROLLBACK-DRILL.md`); confirm health; run booking/accept/OTP smoke with test account.
- Record incident timeline, affected window and recovery evidence; post-mortem.

### B. MongoDB / Redis / queue outage
- Check provider status, replica-set primary/election, disk/connection saturation, Redis memory/eviction.
- Put dispatch/payment mutations in maintenance/read-only pause if data integrity is at risk; keep clients informed via status page/banner.
- After recovery, verify outbox/DLQ replay and reconciliation; never fabricate queued notification/payment success.

### C. Realtime gateway disconnected
- Verify backend/Socket.IO health, Redis adapter (if used), LB WebSocket/sticky/timeouts.
- Clients fall back to polling/resume; confirm customer tracking still updates via poll; check reconnect banner and sequence resume.
- Do not disable auth/idempotency to restore realtime.

### D. Payment/refund/payout/COD variance
- Pause payout batch execution if mismatch detected; verify webhook signature/raw-body logs (no secrets/card data in logs).
- Reconcile provider settlement vs ledger using `scripts/delivery-load-soak.js` reconciliation fixtures/`pilot-reconcile.js` (as appropriate); escalate to L3/Finance.
- Customer-facing "payment pending/failed" must be truthful; no manual paid marking without provider evidence and dual control.

### E. KYC/provider outage or manual-review SLA breach
- Verify provider status and fail-closed responses; keep manual-review queue staffed per approved SLA.
- Do not switch production to `manual_entry` (non-production manual-entry bypass is disabled in production by design); `manual` review-only requires explicit ops review.
- Notify affected riders with next steps; record SLA breach and provider incident evidence.

### F. Push/OTP/SMS/WhatsApp provider outage
- Check provider status/credentials/quota; use configured fallback channel where approved (SMS/WhatsApp DLT templates); keep OTP attempts/lockout intact.
- Do not log raw OTPs or bypass OTP verification; support manual proof/intervention only via documented ops policy.
- For Web Push failures, device tokens marked invalid are pruned per existing notification service; inbox/realtime fallback remains.

### G. Maps/routing/geocoding outage or quota
- Watch daily call-cap alerts (80% warning / 100% stop); fail closed with explicit unavailable status/policy; do not silently substitute straight-line approximate distance for dispatch when `allowApproximate:false`.
- Switch provider config only via approved change/secret rotation; verify contract tests and fallback policy.

### H. Suspected security/privacy/data incident (DPDP)
- Preserve evidence, contain access (revoke sessions/keys), involve L4/DPO/Legal immediately; do not publicly attribute without verification.
- Follow approved DPDP/incident notification procedure (to be attached in `LEGAL-FINANCE-INSURANCE-DPDP-CONTRACTOR-DRAFT.md` §4); record data subjects/categories, timeline and notifications.
- Run tenant/RBAC regression checks (`src/delivery/security` + residual scripts) before reopening if isolation was implicated.

### I. Rider GPS/realtime safety incident
- Use SOS/safety runbook (`SELFIE-SOS-SAFETY.md`), preserve job/event logs, contact rider emergency process; do not fabricate location or disable safety controls.

## 4. Rota template (week starting: __________)

| Date (UTC) | L1 Ops | L2 Backend/Platform | L3 Payments/Finance | L4 Security/DPO | IC | Handover notes / acknowledged test page |
|---|---|---|---|---|---|---|
| Mon ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Tue ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Wed ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Thu ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Fri ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Sat ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |
| Sun ____ | ____________________ | ____________________ | ____________________ | ____________________ | ____________________ | |

Rota publication location: ____________________  Paging tool/test alert evidence: ____________________

## 5. Supporting docs to publish/link with the rota

- `docs/delivery/OBSERVABILITY-SLO.md` (SLOs, dashboards, alerts)
- `docs/delivery/REALTIME-RESUME-FALLBACK.md`
- `docs/delivery/LOAD-SOAK-CHAOS-RECONCILIATION.md`
- `docs/BACKUP-RESTORE.md`, `docs/RELEASE-ROLLBACK.md`
- `docs/delivery/PAYMENTS-ESCROW-PAYOUTS-COD.md`, `KYC-KYB-PROVIDER.md`, `MAPS-ROUTING-GEOCODING-PROVIDERS.md`, `PUSH-MESSAGING-DLT.md`
- `docs/PRIVACY-RETENTION-DELETION-2026-12-15.md`, `docs/MARKETPLACE-RUNBOOK.md`

## 6. Evidence checklist (all PENDING)

- [ ] Named primary/backup for every on-call role and signed acceptance.
- [ ] Published rota for launch + first 4 weeks; holiday/backup coverage.
- [ ] Paging tool configured, escalation policies tested, at least one acknowledged test page per role with timestamp.
- [ ] Dashboards/alerts live with runbook links and routing (P1 wakes on-call; P2/P3 appropriate).
- [ ] Incident channel/status-page/comms templates approved; customer/rider support macros approved.
- [ ] Game-day incident drill executed (staging) with timeline, role participation, gaps and actions.
- [ ] Post-incident review process and on-call compensation/handover policy approved by Founder/HR/Finance.

## 7. Sign-off block (PENDING)

- Ops lead: ____________________  Signature: ____________________  Date: __________
- Engineering manager/CTO: ____________________  Signature: ____________________  Date: __________
- Founder: ____________________  Signature: ____________________  Date: __________
- Status: **PENDING — UNSIGNED TEMPLATE**
