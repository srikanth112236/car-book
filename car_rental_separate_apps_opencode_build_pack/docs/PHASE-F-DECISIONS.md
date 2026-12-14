# Phase F owner decisions

Date: 14 Dec 2026

These are product/commercial decisions, not code gaps. Nothing below is counted
as fixed until an owner chooses an option.

## 1. Translation and FX

Today: locale resolver (branch > company > default), money/i18n scaffolding,
currency snapshots on bookings/quotes/invoices, payments guarded to INR.
No page translation and no FX conversion.

| Option | Scope | Effort | Trade-off |
|---|---|---|---|
| **A. INR-only pilot (recommended)** | English UI, INR display/payments, document the limitation | 0 | Fastest pilot; no FX risk |
| B. Display-only FX | Show an approximate foreign currency using a daily rate snapshot; ledger and payments stay INR | 1–2 weeks | Needs a rate source and a clear “indicative only” notice |
| C. Full multi-currency ledger | Per-branch/plan/invoice currency, FX snapshots, provider support, reporting | 4–6 weeks | Highest correctness burden; Razorpay supports limited currencies |

Decision owner: finance/product. If A, no further code is required for pilot.

## 2. Translation depth

| Option | Scope | Effort |
|---|---|---|
| **A. English pilot (recommended)** | English-only UI, i18n keys already scaffolded | 0 |
| B. English + Hindi | Extract customer/public strings and translate; staff console later | 2–3 weeks |
| C. All supported locales | Customer, staff, driver and admin surfaces | 4–6 weeks |

Decision owner: product/marketing.

## 3. Mobile parity

Today the Expo app has login, trips list and profile; it consumes the same API.

| Option | Scope | Effort |
|---|---|---|
| **A. PWA-first pilot (recommended)** | Customer/driver PWA is the mobile experience; native app stays a companion | 0 |
| B. Driver app slice | Duty, handover photos, SOS, offline queue, push | 3–4 weeks |
| C. Full customer + driver parity | Booking, payments, KYC/handover, chat, notifications, store release | 4–6 weeks + EAS/App Store accounts |

Decision owner: operations/product.

## 4. Payroll payout provider

The payout seam is implemented (`PAYROLL_PROVIDER=local` for development,
`generic-http` with `PAYROLL_BASE_URL`/`PAYROLL_API_KEY` for production).
Before live payouts the owner must provide:
- provider/bank selection and credentials,
- payout/webhook contract and idempotency confirmation,
- reconciliation owner and failure-handling policy.

## 5. Accounting mapping

The export emits `debitAccount`/`creditAccount` labels
(Accounts Receivable, Service Revenue, Bank, Expense: <category>).
Finance must confirm the Tally/Zoho ledger names and any tax/rounding rules
before importing into the books.

## 6. Release gates still external

Azure deployment/DNS, Atlas PITR/DR, Razorpay live keys, email/SMS/WhatsApp
providers, IRP/e-way, legal e-sign, pen test, DPDP/UAT sign-off, and staging
load/soak. These remain tracked in the external registers.
