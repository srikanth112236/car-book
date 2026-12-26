# Legal, Finance, Insurance, DPDP & Contractor Sign-Off Working Draft

Date: 20 Dec 2026
Status: **DRAFT / UNSIGNED — NOT LEGAL, TAX, ACCOUNTING OR INSURANCE ADVICE. All sections PENDING external owner review and signature.**
This working draft converts Track 8.1/8.2/8.6 open items into review checklists and decision records. An owner (counsel,
CA/Finance, insurer/broker, DPO/Compliance, Founder) must review and attach the real signed document before any item is
treated as closed. No approval, policy, cover or agreement is created or claimed here.

---

## 1. Payments, COD, payouts, finance reconciliation & GST (Track 8.1)

### 1.1 Verified platform hooks (code exists and is unit-tested only)

- Razorpay payment adapter (`DELIVERY_PAYMENT_PROVIDER=razorpay`), webhook signature/raw-body verification and verified
  booking settlement (`POST /webhook/delivery/payment`); live/test key validation fails closed on placeholder keys.
- Refund contract/interfaces; live payout HTTP adapter (`DELIVERY_PAYOUT_PROVIDER=http`), COD/UPI QR adapter
  (`DELIVERY_UPI_QR_PROVIDER=http`), rider payout destination onboarding (encrypted at rest, masked in responses).
- Finance readiness script `npm run verify:delivery-payments` checks provider config and external reference vars; it
  verifies reference presence only, never finance accuracy, invoices or approval.
- Reconciliation/drill harnesses: `scripts/delivery-load-soak.js` includes payout batch vs append-only ledger and COD
  collection/remittance variance checks; a reduced local run passed with 0 mismatches (see `LOCAL-DRILLS-EVIDENCE-2026-12-20.md`).

### 1.2 Finance / CA review checklist (owner to complete)

- [ ] Confirm entity/GSTIN, place of supply and GST treatment for delivery platform fee/commission vs rental / rider
      subscription / COD handling; attach CA note and invoice template sample.
- [ ] Confirm Razorpay merchant account live keys, webhook URL registration, webhook secret rotation and settlement
      account; run real sandbox + live smoke evidence (order -> capture/webhook -> refund) and record refs.
- [ ] Confirm escrow/reserve/hold policy for customer prepaid amounts, refund timelines and dispute adjustments; attach
      written policy and owner.
- [ ] Confirm COD remittance owner, cash handling/liability, UPI QR provider account (if COD enabled), daily
      remittance/reconciliation cadence, variance escalation threshold and sign-off.
- [ ] Confirm rider payout provider account/fund source, payout cycle, failure/retry handling, bank/UPI destination
      verification and payout reconciliation evidence.
- [ ] Confirm commission/penalty/incentive accounting entries and reconciliation report evidence; attach
      `DELIVERY_FINANCE_RECON_REF` and `DELIVERY_FINANCE_SIGNOFF_REF`.
- [ ] Confirm GST invoicing/credit-note flow and CA approval ref `DELIVERY_GST_APPROVAL_REF`.

### 1.3 Recorded decisions / evidence references (leave blank until real)

| Item | Reference | Evidence owner | Status |
|---|---|---|---|
| Finance reconciliation evidence | | Finance | PENDING |
| Finance sign-off | | Finance owner | PENDING |
| GST invoicing approval | | CA / Finance | PENDING |
| Escrow / reserve policy | | Founder + Finance | PENDING |
| Refund / dispute policy | | Finance + Legal | PENDING |
| Razorpay live account/webhook evidence | | Payments owner | PENDING |
| COD remittance owner/sign-off (if enabled) | | Ops + Finance | PENDING |
| Live payout provider/fund-account evidence | | Finance + Provider | PENDING |

Sign-off block (Finance/CA):
- Name/Role: ____________________  Signature: ____________________  Date: __________  Reference: ____________________
- Status: **PENDING — NOT SIGNED**

---

## 2. KYC/KYB provider & manual-fallback SLA (Track 8.2)

### 2.1 Local implementation available for demo/dev (non-production)

- `DELIVERY_KYC_PROVIDER=manual_entry` selects `ManualEntryKycProvider` (`manual-entry-kyc`), a **non-production,
  manual-entry bypass** for testing rider onboarding: production resolves `DEV_ADAPTER_DISABLED_IN_PRODUCTION` and fails
  closed. It is explicitly labelled "manual entry" in rider UI/admin; it is not identity verification.
- `DELIVERY_KYC_PROVIDER=manual` remains the production-safe review-only mode (never auto-approves).
- Client + server validate document/vehicle formats (Aadhaar 12 digits, PAN `AAAAA9999A`, DL 12–16 chars, RC/vehicle
  registration standard or BH series, insurance/PUC/permit 6–30 alphanumeric/`-`/`/`). Invalid numbers are rejected
  before provider/DB write; verified by backend unit tests and real browser E2E (`delivery-realtime-kyc-manual.spec.ts`).
- Real browser E2E covers: onboarding rider pending KYC, invalid number refusal on client/server, 7 manual-entry docs,
  provider label, admin detail `verificationProvider: manual-entry-kyc`, automatic activation to active and go online.

### 2.2 Ops/compliance checklist for live provider and manual review

- [ ] Select live provider(s) for KYC/KYB/RC/insurance/PUC/selfie-liveness; complete DPA/data-processing terms and
      security review; store API key/base URL/webhook secret in secret manager; record `DELIVERY_KYC_PROVIDER_ACCOUNT_REF`.
- [ ] Map provider-specific request/response/webhook payloads if they differ from generic HTTP adapter contract; test
      sandbox verify/reject/manual_review/recheck transitions and signed webhook replay.
- [ ] Define manual-review queue ownership, staffing hours, SLA (configured default 24h), escalation and queue monitoring;
      record `DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF`.
- [ ] Define document expiry/recheck cadence (default 30 days verified docs), vehicle registration/insurance validity and
      rider notification/blocking policy.
- [ ] Confirm retention of document numbers/files (raw numbers are not stored by backend in current design; verify files
      in private storage are encrypted/access-controlled and covered by DPDP/retention review §4).
- [ ] Confirm no raw document numbers/selfies appear in logs, audit, analytics or support exports; run and attach evidence.

### 2.3 Recorded evidence references

| Item | Reference | Evidence owner | Status |
|---|---|---|---|
| KYC provider account/DPA | | Compliance + Provider | PENDING |
| Manual fallback SLA & staffed queue | | Ops lead | PENDING |
| Sandbox/production verification evidence | | Compliance | PENDING |
| Webhook signed delivery/replay evidence | | Backend + Provider | PENDING |
| Recheck/expiry process approval | | Ops + Legal | PENDING |

Sign-off block (Ops/Compliance):
- Name/Role: ____________________  Signature: ____________________  Date: __________  Reference: ____________________
- Status: **PENDING — NOT SIGNED**

---

## 3. Insurance, prohibited items & liability/claims (Track 8.6, D8)

### 3.1 Insurer/broker questionnaire (to be answered in writing by insurer/broker)

- [ ] Named insured, policy type, policy number, period, sum insured/declared-value basis and premium owner.
- [ ] Goods-in-transit scope: per-parcel/per-consignment limits, high-value exclusions, prohibited goods list, packing
      requirements, transit geography/time exclusions, theft/weather/damage events and claim intimation window.
- [ ] Rider/contractor coverage: whether riders are covered, personal accident/third-party liability treatment, vehicle
      and licence/insurance requirements and subrogation/recourse.
- [ ] Customer/consignor obligations: accurate declared value and item description, prohibited-items attestation, proof
      of handover (OTP/photo/signature), packaging/photos and claim evidence requirements.
- [ ] Claims workflow: who files, evidence checklist, SLA, settlement authority, customer communication, rider penalty/
      waiver treatment and dispute escalation.
- [ ] Written confirmation that the platform's quote/disclosure text ("Insurance not yet active" until policy bound)
      is accurate and what customer-facing wording is approved once bound.

### 3.2 Legal/ops policy checklist

- [ ] Final prohibited-items list reviewed by Legal/Ops; customer attestation wording and rider failed-job reporting
      reasons (`prohibited_item`, `oversized_item`, `unsafe_condition`) approved.
- [ ] Loss/damage liability split between customer, rider, platform and insurer; liability cap/limitation wording and
      dispute/claims policy approved; record `DELIVERY_LIABILITY_TERMS_REF`.
- [ ] Terms of service / rider partner terms / privacy notice cross-references consistent with final policies.
- [ ] Do not advertise insurance cover in UI/marketing until the signed policy exists; keep current explicit "not yet
      active" disclosure until then.

| Item | Reference | Evidence owner | Status |
|---|---|---|---|
| Goods-in-transit policy / cover note | | Founder + Broker | PENDING |
| Prohibited items policy + attestation text | | Legal + Ops | PENDING |
| Liability / claims policy | | Legal + Founder | PENDING |
| Customer-facing insurance disclosure wording | | Legal | PENDING |

Sign-off block (Insurer/Broker + Legal):
- Insurer/Broker Name: ____________________  Policy/Quote Ref: ____________________  Date: __________
- Legal Name/Role: ____________________  Signature: ____________________  Date: __________
- Status: **PENDING — NOT SIGNED**

---

## 4. DPDP / privacy / data-retention working draft (Track 8.6)

### 4.1 Platform data inventory to validate with counsel/DPO

| Data category | Examples in platform | Purpose | Proposed retention (owner to confirm) | Current technical controls / notes |
|---|---|---|---|---|
| Account & KYC | user/rider name, phone/email, role, company; rider documents metadata; raw document numbers not stored by backend | Onboarding, eligibility, support, legal compliance | Active account + statutory period after closure (TBD) | KYC raw numbers sent only to provider; admin responses mask/omit sensitive fields; payout details encrypted at rest (`enc:v1:`) |
| Delivery job & proof | addresses/geolocation pins, parcels/attestation, OTP hashes, proof photos/signature, events, chat/support notes | Fulfilment, disputes, safety, fraud prevention | Job/proof media retention configurable (TBD) | OTP stored hashed; proof media access controls/retention purge scripts; location retention env `DELIVERY_LOCATION_RETENTION_DAYS` |
| Live location / telemetry | rider GPS pings, device/vehicle info, mock/accuracy flags | Dispatch/tracking/safety/fraud | Short TTL (configured) + audit/aggregate (TBD) | Adaptive throttle, stale flags, retention purge; no PWA background claim, native bridge requires explicit permission |
| Payments & finance | payment/refund/payout/COD records, ledger, invoices, tax data | Payments, reconciliation, GST/accounting | Statutory financial retention (CA to confirm) | Append-only ledger; payout details encrypted/masked; no card data stored by app |
| Notifications/consent | push subscription endpoint/keys, notification preferences, DPDP consents/requests | Service messages, marketing (if any), rights requests | Active + request audit retention (TBD) | Preference centre, consent/request tooling, push device pruning |
| Audit & security | audit logs, admin actions, security events, IP/user-agent as applicable | Security, audit trail, abuse/fraud | Statutory/security retention (TBD) | Chain/repair tooling, RBAC/tenant isolation tests |

### 4.2 DPDP checklist (for Legal/DPO review)

- [ ] Notice: itemised notice in plain language (English + Hindi/regional as required) covering data categories, purposes,
      legal basis/consent, sharing with riders/insurers/payment/KYC/maps/messaging providers, cross-border storage and
      grievance/DPO contact; attach approved copy and version/date.
- [ ] Consent: capture purpose-wise consent where required (e.g. location/background location, notifications, marketing);
      withdrawal mechanism and effect documented; no bundled consent where separate consent is needed.
- [ ] Data minimisation/accuracy: verify collection limited to purposes; rider/customer correction flows; document
      numbers masked/not logged; confirm no unsolicited analytics/tracking scripts in rider/customer pages.
- [ ] Retention & deletion: approve retention table (all data categories above + backups + audit/legal hold exceptions),
      deletion/erasure workflow and confirmation evidence; schedule periodic retention job runs and record sign-off.
- [ ] Data principal rights: access, correction, erasure, grievance redressal, nomination; define SLA, owner and triage
      workflow; test at least one request end-to-end outside the repo and record evidence.
- [ ] Security safeguards: access control, encryption in transit/at rest, logging/monitoring, vendor DPAs, breach
      detection and notification procedure with timelines and incident commander.
- [ ] Children/vulnerable data/prohibited personal data collection review; no unnecessary ID numbers stored.
- [ ] Cross-border transfer/storage and sub-processor register (MongoDB/Cloud provider, maps, push, SMS/WhatsApp email,
      storage) reviewed and approved.
- [ ] Grievance/DPO contact published on website/app and in rider agreement; complaint log and escalation path.

| Item | Reference | Evidence owner | Status |
|---|---|---|---|
| DPDP notice/consent (final approved) | | Legal/DPO | PENDING |
| Retention & deletion schedule | | DPO + Ops + Security | PENDING |
| Rights/grievance workflow evidence | | DPO + Support | PENDING |
| Data-processing agreements / sub-processor register | | Legal + Security | PENDING |
| Breach response plan & contact | | Security + DPO | PENDING |

Sign-off block (DPO / Legal):
- Name/Role: ____________________  Signature: ____________________  Date: __________  Reference: ____________________
- Status: **PENDING — NOT SIGNED**

---

## 5. Rider independent-contractor agreement working draft (Track 8.6, D3)

This is a clause checklist for counsel; it is not a contract and creates no rights/obligations until executed.

- [ ] Parties, platform entity, territory/city scope, onboarding conditions (KYC/vehicle/insurance/plan) and term.
- [ ] Independent-contractor status: no employment/agency/partnership, rider controls hours/acceptance subject to
      platform rules, right to use other platforms (subject to law), no guaranteed earnings.
- [ ] Subscription plan/commission/penalties/incentives transparent schedule; deductions/waivers and dispute/appeal
      process; no unlawful wage deduction; cancellation/termination and deactivation appeal rights.
- [ ] Payout terms: bank/UPI destination responsibility, payout cycle, TDS/tax collection/reporting, GST/ITR
      responsibility, chargeback/fraud recovery and ledger statements.
- [ ] Rider obligations: valid licence/RC/insurance/PUC/permits as applicable, training/safety, prohibited items refusal,
      proof/OTP handover, customer data confidentiality, device/GPS consent and mock-location prohibition, no
      sub-contracting without consent.
- [ ] Insurance/liability allocation: who insures vehicle/rider/goods in transit, claims cooperation, indemnity limits.
- [ ] Data/DPDP: rider personal data notice, location/background tracking while online, proof/photo usage, retention,
      grievance/DPO contact; withdrawal consequences (cannot serve jobs without location while online).
- [ ] Grievance/redressal, applicable law/jurisdiction, notices, amendments, severability, entire agreement and
      e-signature/acceptance logging.
- [ ] Tax/legal review of contractor classification risk, TDS section/rate, GST registration threshold if applicable.
- [ ] Versioned acceptance record in app (rider id, agreement version/hash, timestamp, IP/device as permitted) and
      re-acceptance on material change; evidence stored.

| Item | Reference | Evidence owner | Status |
|---|---|---|---|
| Final contractor agreement (counsel-reviewed) | | Legal + Founder | PENDING |
| Tax/TDS treatment note | | CA/Finance | PENDING |
| Rider acceptance audit evidence in app | | Engineering + Legal | PENDING |
| Grievance/appeal SOP | | Ops + Legal | PENDING |

Sign-off block (Founder + Legal + Finance):
- Founder: ____________________  Legal: ____________________  Finance/CA: ____________________  Date: __________
- Status: **PENDING — NOT SIGNED**

---

## 6. Consolidated legal/insurance launch sign-off (PENDING)

We confirm that the above sections have been reviewed by the named owners, real signed policies/agreements/approvals
are attached in the evidence store, and the customer/rider-facing wording matches those documents. Until this block is
signed with real details it remains **PENDING** and `DELIVERY_LEGAL_SIGNOFF_REF` must stay empty.

- Founder / Authorised Signatory: Name ____________________  Signature ____________________  Date __________
- Legal counsel: Name ____________________  Signature ____________________  Date __________
- Finance/CA: Name ____________________  Signature ____________________  Date __________
- Insurance broker/insurer (policy ref): Name ____________________  Signature ____________________  Date __________
- Consolidated evidence reference (stored externally): ____________________
- Status: **PENDING — NOT SIGNED**
