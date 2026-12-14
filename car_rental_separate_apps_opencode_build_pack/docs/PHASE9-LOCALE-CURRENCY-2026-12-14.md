# Phase 9 — Locale & multi-currency (S14)

_Executed 14 Dec 2026. Code-side infrastructure and tests complete; full UI
translation and FX conversion are explicitly deferred._

## 1. One resolver (tenant → branch → default)

`LocaleResolverService` resolves `locale`, `currency` and `timezone` with the
precedence **branch override > company settings > defaults**:

| Source | Locale | Currency | Timezone |
|---|---|---|---|
| Branch config | `en-IN`/`en-US`/`en-GB`/`hi-IN` | `INR`/`USD` | IANA zone |
| Company settings | same | same | same |
| Default | `en-IN` | `INR` | `Asia/Kolkata` |

Endpoints:
- `GET /api/v1/settings/locale` (authenticated; optional `?branchId=`)
- `GET /api/v1/public/locale?companyId=&branchId=` (public pricing/booking)
- Response: `{ locale, currency, timezone, paymentCurrency, sources }`

The resolver caches per company+branch for 30s; company/branch config writes
clear the cache (`invalidateLocaleCache`), so a currency change is visible on
the next request. Invalid locales/currencies/timezones fall back to the
default instead of breaking the page.

Settings/branch-config accept `locale` in addition to the existing `currency`
and `timezone`, with enum validation.

## 2. Currency storage

`currency` and `locale` are now snapshotted on the money documents so a later
settings change does not rewrite history:

- `bookings.currency` / `bookings.locale` (set from the resolved branch)
- `quotes.currency` / `quotes.locale`
- `invoices.currency` / `invoices.locale`
- `payments.currency` (existing; now uses the booking currency)

Payments:
- `LocaleResolverService.assertOnlinePaymentCurrency()` rejects anything except
  **INR** before a Razorpay order is created (booking balance + deposit flows).
- Orders return the booking currency; totals remain stored as plain numbers.

## 3. Frontend

- `LocaleProvider` loads the effective locale once (authenticated console or
  public endpoint), sets `document.lang`, and feeds the helpers.
- `formatMoney` / `money` use `Intl.NumberFormat` with the active locale and
  currency; `inr()` now delegates to `formatMoney`, so every existing finance
  surface follows the configured currency without per-file changes.
- `formatDateInZone` renders with the configured IANA zone.
- Migrated dynamic amounts on the public booking, CaaS plans/pricing and
  customer booking surfaces. Static marketing copy and platform-plan price
  strings remain INR-labelled (product/pricing content, not tenant data).
- `src/lib/i18n.ts` is the translation scaffold: catalogs for `en-IN`,
  `en-US`, `en-GB`, `hi-IN`, key fallback to `en-IN`, and `{{var}}`
  interpolation. Components can adopt `useI18n()` incrementally.

## 4. Tests

Backend `locale-resolver.service.spec.ts`:
- branch > company > default precedence
- unsupported locale/currency/timezone fallback
- per-company/branch cache + invalidation
- INR payment guard accepts INR, rejects USD/EUR
- timezone matrix: New York winter/summer DST (07:00 vs 08:00), Kolkata
  +05:30, UTC 12:00, invalid/empty input

Frontend `money.test.ts` + `i18n.test.ts`:
- INR/en-IN defaults, USD/en-US switch, explicit currency override
- invalid amount → 0, DST/timezone formatting
- translation fallback, interpolation, unsupported locale normalisation

Evidence: backend **61 suites / 263 tests**, frontend **42 tests**, Playwright
`ui-public` + `ui-phase9` + `ui-customer` **15/15** after the provider change.

## 5. Deferred / owner decision

- Full UI translation (all pages/strings): scaffold exists; incremental
  translation is product work.
- FX conversion. Display/store currency is per tenant/branch, but there is no
  exchange-rate service; configuring USD is display/storage only and online
  payments stay INR by the guard. If the business stays INR-only, close S14 as
  “won’t-fix now” with an owner decision.
- Static pricing-page copy and superadmin plan prices still render `₹` literals
  because they are platform catalogue content, not tenant money.

## 6. How to verify

```bash
# public resolver
curl "http://localhost:4100/api/v1/public/locale?companyId=comp_demo_seed01"

# authenticated resolver (as tenant admin)
curl -H "Authorization: Bearer $TOKEN" "http://localhost:4100/api/v1/settings/locale"

# set a branch override (settings.manage)
curl -X PATCH -H "Authorization: Bearer $TOKEN" -H 'content-type: application/json' \
  -d '{"currency":"USD","locale":"en-US"}' \
  "http://localhost:4100/api/v1/settings"
```

A `USD` tenant can display/store USD, but attempting a Razorpay order returns
400 until the provider supports that currency.
