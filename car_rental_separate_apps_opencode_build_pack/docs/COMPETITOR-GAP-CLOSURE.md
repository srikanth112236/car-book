# Competitor gap closure

This closes the three gaps identified against Zoomcar/Revv, Turo/Getaround and subscription-led products. Every rule below is enforced server-side; UI only reflects server state.

## 1. Doorstep delivery and collection

### Booking fields

`Booking.delivery` stores:

- `mode: 'doorstep'`
- `address`, `windowStart`, `windowEnd`
- `fee`, `feeTax`, `feeGross`
- `status: pending | assigned | en_route | delivered | collected`
- `otp` (delivery), `collectionOtp` (return collection)
- `assignedAt/By`, `deliveredAt/By`, `collectedAt/By`
- `otpAttempts`, `otpLockedUntil`

### Creation

`POST /bookings` accepts:

- `handoverMode: 'hub' | 'doorstep'`
- `deliveryAddress`
- `deliveryWindowStart`, `deliveryWindowEnd`

When `handoverMode === 'doorstep'`:

- an address is mandatory;
- the fee is priced by the server, never by the client:
  - `CompanySettings.doorstepFee` when configured;
  - otherwise a flat ₹499;
  - ₹0 when the selected package already has a mobilisation line;
- delivery/collection OTPs are generated with a crypto RNG;
- the taxable add-on is added to `subtotal`, `tax` and `total` so invoices reconcile.

Public self-service booking (`POST /public/booking`) accepts the same fields. The customer portal and public booking UI expose the choice.

### State machine gates

`BookingStateService` now blocks:

- `Ride Started` until `delivery.status === 'delivered'`;
- `Completed` until `delivery.status === 'collected'`.

Pickup inspection approval already runs through `Ride Started`, and return approval through `Completed`, so both handover gates apply without duplicate logic.

### Operations API

| Method | Path | Purpose |
|---|---|---|
| POST | `/bookings/:id/delivery/assign` | Mark a driver assigned |
| POST | `/bookings/:id/delivery/en_route` | Driver is on the way |
| POST | `/bookings/:id/delivery/delivered` | Verify delivery OTP |
| POST | `/bookings/:id/delivery/collected` | Verify collection OTP |

OTP rules:

- driver responses never include `otp` or `collectionOtp` (sanitized in booking reads, transitions and delivery responses);
- five wrong attempts lock OTP checks for 15 minutes;
- a valid OTP resets the attempt counter.

## 2. Check-in/out evidence, damage waiver and immutable proof

### Damage waiver

`POST /bookings` accepts `damageWaiverTier: basic | plus | premium` and requires `damageWaiverAccepted: true`.

| Tier | Fee | Coverage |
|---|---|---|
| Basic | 5% of rental subtotal | ₹15,000 |
| Plus | 9% | ₹35,000 |
| Premium | 14% | ₹60,000 |

The fee is server-computed, taxable, and written to `Booking.damageWaiver` (`fee`, `feeTax`, `feeGross`, `coverageLimit`, `termsVersion`, `acceptedAt`, `acceptedBy`).

When a damage claim is approved:

- coverage is applied up to the limit;
- only the customer-payable remainder is billed to the booking;
- a fully covered claim is marked `waived` and never increases the booking total;
- partial claims record `waiverApplied`, `customerPayable` and `waiverAbsorbed`;
- events `booking.damage.billed` / `booking.damage.waived` are emitted.

### Immutable evidence chain

Every inspection submission and approval appends an entry to `Booking.evidenceChain`:

- `inspectionId`, `type`, `inspectionHash`
- `payloadDigest` — SHA-256 of the canonical inspection evidence (media refs, damage, signatures, odometer, fuel, submitter, timestamp)
- `prevHash` — previous chain hash, or `GENESIS`
- `hash` — SHA-256(`prevHash|payloadDigest`)
- `at`

`GET /bookings/:id/evidence-chain` returns the entries plus `valid`, recomputing every link. Editing a media reference, damage item, signature or odometer changes the digest and breaks verification.

The admin booking detail page renders the chain and its verification state. The evidence chain is additive: existing photo/video capture is unchanged.

## 3. Subscription promos connected to the discount engine

### Validation

`POST /subscriptions/validate-promo` (staff) and `POST /portal/subscriptions/validate-promo` (customer) accept `{ code, planId }` and return:

```json
{
  "eligible": true,
  "reason": "Promo applied to the first cycle",
  "code": "SAVE10",
  "discount": 100,
  "monthlyFee": 1000,
  "finalFirstPayment": 900,
  "snapshot": { "code": "SAVE10", "kind": "percentage", "value": 10, "discount": 100, "appliedTo": "first-cycle" }
}
```

Validation checks:

- code exists, is active and within `validFrom`/`validTo`;
- tenant usage limit;
- minimum amount;
- customer-specific codes;
- per-customer limit (counted from payments carrying the code);
- vehicle/package-restricted promos are rejected for subscription plans.

### Application

`POST /subscriptions/subscribe` and `POST /portal/subscriptions/subscribe` accept `promoCode`.

- the promo discount applies to the first cycle only;
- `CustomerSubscription` stores `promoCode`, `promoDiscount`, `promoSnapshot` and `firstPaymentAmount`;
- the initial payment carries `couponCode` and the discounted amount;
- usage is incremented atomically after the initial payment is written;
- future cycles remain at the plan price.

The customer subscription UI includes promo validation before subscribing, and the discounts screen states that generic coupons also apply to subscription first cycles.

## Verification

- Backend: `46` suites / `194` tests passing.
- Frontend: `21` tests passing; `tsc --noEmit` and production Vite build passing.
- New backend coverage: doorstep Ride Started/Completed gates; subscription promo percentage, cap, expiry, usage and per-customer rules.
