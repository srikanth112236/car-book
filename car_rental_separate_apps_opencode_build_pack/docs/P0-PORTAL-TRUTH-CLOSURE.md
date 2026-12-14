# P0 portal truth closure

This records the P0 implementation pass for the customer and driver portals.

## Completed

### 1. Demo/fake data removed from production UI

Customer:

- Removed `VIP Customer`, `DPDP Verified`, `256-bit SSL`, `WebSocket Live Sync` claims from the dashboard.
- Removed unconditional `KYC Verified` from active ride cards.
- Removed hardcoded driver `ON DUTY`, `Commercial LMV verified` and `PCC cleared` claims.
- Removed fabricated pickup/return odometer, fuel and "pristine/no damage" notes.
- Removed hardcoded `Gold Member` from the customer shell.
- Removed hardcoded invoice provider/GSTIN; invoice now uses company settings.
- Removed hardcoded quote vehicle prices; quote is "rate on request" unless a live admin package exists.
- Removed hardcoded CaaS UPI handle; uses configured company UPI if available.
- Removed fake profile defaults (`Ref User`, `5555555555`, `user@example.com`, `Acme Technologies`, fake GSTIN, fake addresses).
- Removed fake driver verification badges from the profile preview.

Driver:

- Replaced the hardcoded weekly roster and fake vehicle readiness page with a truthful availability page backed by driver status and real/empty states.
- Removed fake historical trips, fake fares, fake batta, fake rating and fake distances.
- Removed fake fallback plate numbers.
- Disabled local payroll seeding and fake paid salary records; driver payroll now shows an empty state until a server record exists.
- Driver status/break now goes through `PATCH /drivers/me/status`.

### 2. False-success actions fixed

- Customer handover no longer shows success when the server write fails.
- Customer KYC submission now requires the server handover call to succeed.
- Address add/remove now awaits persistence and rolls back on failure.
- Driver dispatch acknowledgement only marks the shift after the server transition succeeds.
- Driver break/availability now reports success only after the backend update.
- Offers, rewards and reviews are now labelled as request/preview/local-only instead of claiming backend completion.

### 3. Billing truth

- Removed the displayed 15% annual CaaS discount because the backend does not implement annual billing yet. The UI now states annual billing is coming soon.
- Portal invoice uses company name/GSTIN from settings and real line-item labels.
- Removed the hardcoded 18% GST label.
- Quote price is only shown when an active admin package supplies it.
- Portal payment copy now says "submit a payment reference for finance verification" instead of "instant settlement".

### 4. KYC/compliance badges

- KYC status in handover and customer summary is now derived from `kycDocuments.verifiedAt/status`.
- Staff-verified handover badge is conditional.
- Uploaded documents are labelled "uploaded", not "verified".
- Driver verification preview no longer claims PCC/licence verification without a server record.

### 5. PII lifecycle

- Removed full KYC image writes to `localStorage`.
- KYC/handover images are kept only in the scoped IndexedDB draft store.
- Customer logout now calls `clearAllHandoverMedia()`.
- Local profile storage strips KYC image fields.

### 6. Backend support

- `GET /public/company` now returns `email`, `address`, `gstin` and `upiId` when configured, so invoices and payment instructions do not need hardcoded tenant data.

## Still P1, not P0

These are intentionally not claimed as complete:

- Real self-serve booking and gateway checkout in the customer portal.
- Real loyalty redemption, offer claim, and review persistence.
- Annual CaaS billing.
- Server-backed driver payroll and per-trip earnings.
- Driver roster publication and vehicle-readiness API.
- Customer live map and public share link.
- Invoice PDF download.
- Damage-dispute customer UI.
- Accessible modal/confirm replacement for `window.prompt`, `window.confirm` and `window.print`.
- Driver offline trip queue.

## Final pre-pilot P0 audit (22 Nov 2026)

The original P0 pass was re-audited against the running code and seeded tenant. Remaining production-visible leaks were removed:

- **Legacy role-profile switch removed**: the customer profile page no longer renders Driver/Admin profile tabs, no longer saves driver/admin data to `localStorage`, and no longer shows local-only success messages. Driver and admin profiles use their dedicated server-backed pages.
- **Customer KYC truth**: uploaded documents show `Uploaded`; `Verified` only appears when the server has `verifiedAt/status=verified`. “Live photo”, phone and contract badges were corrected to avoid unverified claims.
- **KYC media persistence**: KYC images are uploaded to the server first. Base64 previews are kept only in React state; only server URLs may be cached in the scoped IndexedDB draft. Logout purges the draft. No full KYC image is written to `localStorage`.
- **False-success paths**: profile/address saves now throw when the customer is not tenant-linked; KYC uploads fail closed; clipboard copy reports failure instead of claiming success.
- **Fallback values**: removed the remaining fuel fallback (`80%`) and invented plate fallback; missing values now render as `—` / `Plate not assigned`.
- **Reserved tenant cleanup**: removed the stray `platform_global` tenant document; platform staff users remain, but no tenant document uses the reserved ID.
- **P0-01 to P0-05** are now code-closed; no production UI path in this scope renders invented data or claims a write succeeded locally.

### Verification

- Backend build: green.
- Backend tests: **46 suites / 194 tests passed**.
- Frontend typecheck/build: green.
- Frontend tests: **8 files / 26 tests passed**.
- `scripts/verify-security-residuals.js`: **ok**, zero plaintext Aadhaar/PAN/bank fields and zero `platform_global` tenants.
- `scripts/verify-slot-lock.js`: **all five checks pass** (serialized/conflict/uniqueness/reuse/booked enforcement).
- `scripts/pen-test-cross-tenant.js`: **0 leaks**, evidence fresh for the reconciliation gate.
- `scripts/pilot-uat.js`: **12 passed / 0 failed** against the local seeded tenant.
- `scripts/pilot-reconcile.js`: **passed**, with 0 double bookings, 0 allocation/vehicle/driver/slot mismatches, 0 stuck assets and fresh cross-tenant evidence. Healing is idempotent on a second run.
- Browser session storage: no access/refresh/JWT values; only the CSRF cookie is readable.
- Driver browser smoke: duty, active trip, pickup/drop actions, masked passcode + reveal, release dialog, profile and trips pages load without application console errors.

### External gates still required for a live pilot

These are not code P0s and cannot be completed from the local repo alone: live Razorpay/telematics/SMS/push credentials, Redis/BullMQ in the target environment, staging restore/load/chaos evidence, a fresh cross-tenant run on the staging tenant pair and signed UAT sign-off.

See `docs/REMAINING-CAVEATS.md` for the consolidated non-critical caveat list.
