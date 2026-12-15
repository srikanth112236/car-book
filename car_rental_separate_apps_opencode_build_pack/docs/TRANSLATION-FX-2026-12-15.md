# Full UI translation + display-only FX

Date: 15 Dec 2026

Closes the Phase F owner-decision item **Full UI translation + FX** with the
following product decisions:

- **Translation — all shipped surfaces:** English + Hindi across public,
  customer, driver, staff, admin and SuperAdmin surfaces, with English as the
  source and safety fallback language. Additional locales remain supported by
  the locale resolver and can be added by extending the catalog.
- **FX — display-only:** the tenant settlement currency remains authoritative
  for bookings, quotes, invoices, payments and ledger/report totals. Optional
  foreign-currency display uses platform-managed, daily, indicative rates.
  Online payments and provider charging remain INR-only.
- **Explicitly not chosen:** a multi-currency ledger with per-invoice/provider
  settlement currencies. That larger option remains future work.

## Translation implementation

### Runtime coverage

The product had hundreds of hard-coded English strings across 500+ files. A
safe, complete migration would require a large JSX rewrite; instead this phase
adds a hybrid translation layer:

- `src/lib/i18n.ts` — typed locale list, key catalogs, interpolation,
  conservative phrase/word lookup and English fallback.
- `src/lib/i18n-phrases.ts` — Hindi catalog for navigation, public marketing and
  conversion copy, authentication, customer/driver/admin portals, common
  actions/statuses, relay workflows, settings, FX, notifications and error/empty
  states, plus a word-level fallback for assembled labels.
- `src/shared/providers/DomI18nTranslator.tsx` — a scoped DOM bridge that
  translates text nodes and translatable attributes (`placeholder`, `title`,
  `aria-label`, `alt`, button values) across every rendered surface. It keeps
  the original English source, restores it on locale change/unmount, skips
  code/input/script/style/explicit no-translate regions, and ignores its own
  mutations to avoid loops. Unknown strings and tenant-authored content remain
  English rather than being blanked or mistranslated.
- Legacy currency literals (`₹`, `Rs.`, `INR`) inside rendered text are rewritten
  to the active display currency by the same bridge. Values written with
  `k`/`L`/`Cr` shorthand are deliberately left untouched, and money surfaces
  that already use the shared `inr()`/`formatMoney()` helpers convert through
  `src/lib/money.ts` instead.

### Locale selection and persistence

- Effective locale precedence: **per-browser user override → branch → company →
  `en-IN` default**.
- Language selector is available on staff/admin headers, public navigation,
  authentication, customer portal and driver portal.
- User override is stored per browser (`wh-ui-locale`); tenant/company defaults
  are configured in Company Settings and resolved by the existing server-side
  branch/company resolver.
- Company Settings now exposes **Default language** plus separate
  **Settlement currency** and **Default display currency** fields.

### RTL/SEO/accessibility notes

- All shipped locales are LTR; `html lang` and `dir` are updated at runtime.
- No element identity or component state is replaced by translation; only text
  and presentation attributes change.
- Translating the document title is covered by the same DOM bridge, so public
  route changes remain translated after navigation.

## FX implementation

### Rate model

- `FxRate` collection stores **quote units per 1 INR**, with one publication per
  quote currency per UTC day, source (`manual|seed|import`), publisher and note.
- INR is the pivot because the online provider charges INR. Cross rates are
  derived through INR, so display conversions work for any supported pair.
- Supported display currencies: `INR`, `USD`, `EUR`, `GBP`, `AED`, `SGD`,
  `AUD`, `CAD`.
- If a daily manual rate is missing, built-in indicative fallback values (or
  `FX_DEFAULT_RATES` JSON) are used and labelled `fallback`; the UI always shows
  an indicative badge. The fallback is never represented as a live market rate.

### APIs

Public, read-only, throttled:

- `GET /fx/currencies` — pivot, supported display currencies, payment currencies
  (`INR`), display-only disclaimer.
- `GET /fx/rates?base=INR&date=YYYY-MM-DD` — latest rate table, per-currency
  source, fallback list, as-of date and indicative disclaimer.
- `GET /fx/convert?amount=1000&from=INR&to=USD&date=...` — display-only
  conversion response with amount, converted value, rate, source, as-of and
  disclaimer.

SuperAdmin, `SuperAdminGuard`:

- `GET /superadmin/fx/rates` — current table.
- `GET /superadmin/fx/history?limit=100` — publication history.
- `POST /superadmin/fx/rates` — upsert a day/currency rate with audit action
  `fx.rate_published`; INR cannot be republished as a non-1 quote.

### Frontend display flow

- `LocaleProvider` loads the effective locale plus public FX table and applies a
  display-only conversion to the shared money helpers. Settlement currency is
  tracked separately from display currency.
- Header/public/customer/driver/auth controls show language and display-currency
  selectors. When display differs from settlement, an `FX`/indicative badge and
  tooltip show the rate and as-of date.
- Company Settings shows settlement currency and default display currency
  separately, with the online-charging caveat.
- SuperAdmin **FX & Currency Desk** (`/superadmin/fx`) publishes rates, shows
  latest per-currency source (manual/fallback) and publication history.
- Booking/invoice/payment payloads and backend ledger math are unchanged; all
  conversions are presentation-only on the client.

## Verification

| Check | Result |
|---|---|
| Backend build / lint | green (lint warnings only) |
| Backend unit | **86 suites / 383 tests** |
| Frontend typecheck / build / lint | green (lint warnings only) |
| Frontend unit | **14 files / 50 tests** |
| `api-fx-i18n` | **1/1** |
| `ui-fx-i18n` | **3/3** (staff Hindi/USD, public Hindi nav, SuperAdmin FX publish) |
| OpenAPI | regenerated, **674 paths** (+5) |
| Full desktop Playwright | **182 executed — 180 passed, 1 customer-booking data-volume failure (test hardened in the following commit), 1 known `api-api-key-rotation` flake (passed on retry)** |

New/updated tests:
- `src/fx/fx.util.spec.ts` — supported currencies, fallback table, base/cross
  conversion, two-decimal rounding and invalid amounts.
- `src/settings/locale-resolver.service.spec.ts` — display currency in the
  resolver result.
- `src/lib/i18n.test.ts` — key catalogs, interpolation, exact phrase translation,
  whitespace preservation and conservative word fallback.
- `src/lib/money.test.ts` — settlement currency, display-only FX rate, explicit
  formatting, safe fallback and DST formatting.
- `e2e/api-fx-i18n.spec.ts` — public rates/conversion, SuperAdmin publication
  and audit-ready history, tenant denial, invalid INR publication, tenant locale
  defaults.
- `e2e/ui-fx-i18n.spec.ts` — staff Hindi/English and USD selector, indicative
  flag, public nav translation/reload, SuperAdmin FX console publication.

## Scope and caveats

- The Hindi catalog covers shipped UI phrases and common assembled labels; any
  phrase not yet in the catalog falls back to English. This is deliberate and
  safe, but marketing/legal content edits may require adding new phrases to the
  catalog.
- Language/display-currency choice is a per-browser preference; tenant defaults
  are server-resolved. Cross-device user preference sync is not part of this
  slice.
- FX is **display-only**. Invoices, accounting exports, payments, refunds,
  settlements, reconciliation and reports remain in the settlement currency.
  Online charging is INR-only until the provider and finance owners approve
  additional currencies.
- Multi-currency ledger/provider settlement, live market-rate integrations and
  tax/rounding rules for foreign-currency invoices remain future work.
