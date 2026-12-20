# Timestamp-Aware Picker + Booking Buffer Gap (Chunk 1.6)

Date: 19 Dec 2026
Status: **Track 1 / Chunk 1.6 complete - timestamp picker + configurable turnaround buffer verified**

Sources of truth:
- Backend availability/buffer: `car-rental-backend/src/marketplace/listings/listing-availability.ts` (`bookingBufferMinutes`, `isRangeAvailable`)
- Backend callers: `marketplace-catalog.service.ts` (`list`, `quote`, `facets`), `marketplace-booking.service.ts` (`assertAvailable`), `marketplace-listings.service.ts` (`availability`)
- Frontend helpers/state: `car-rental-frontend/src/features/public/lib/booking-window.ts`, `lib/search-state.ts` (`toTime`, timestamp window)
- UI: `car-rental-frontend/src/features/public/components/marketplace/TimestampRangePicker.tsx`

---

## 1. Timestamp contract

- Search state carries `fromDate`/`toDate` (`YYYY-MM-DD`) plus optional `fromTime` / `toTime` (`HH:mm`), all persisted in the URL (`toTime` added in this chunk). Times are interpreted as IST (`+05:30`).
- When a time is set, `searchStateToFilters` sends full timestamps:
  - `from = 2027-02-10T09:30:00+05:30`
  - `to   = 2027-02-10T17:30:00+05:30`
- When no times are set, the legacy date-only values (`2027-02-10`) are preserved unchanged.
- **Validation:** when both sides include a time (or one side has a time and both dates exist), return must be strictly after pickup. Invalid windows:
  - are kept in the URL so the user can fix them,
  - are omitted from `from`/`to` API filters (no bad requests),
  - show an accessible `role="alert"` message (`Return must be after pickup time.` / `Pickup or return date/time is invalid.`).
- Backend validation fails closed: `/public/marketplace/listings` and `/facets` reject malformed dates (`valid dates`) and non-increasing timestamp windows (`to must be after from`) with `400`; legacy date-only same-day links remain accepted. `/quote` already rejects `to <= from`.

## 2. Turnaround buffer (configurable)

- Env: `MARKETPLACE_BOOKING_BUFFER_MINUTES` (default **60**, allowed 0-240; invalid/negative fall back to 60). Added to `.env.example`.
- `isRangeAvailable` accepts `bufferMinutes`; each existing busy booking interval is expanded by the buffer on **both sides** (`[busy.from - buffer, busy.to + buffer]`). Half-open interval semantics mean a booking exactly boundary-aligned (e.g., 60 minutes after a return with a 60-minute buffer) is allowed; anything inside the buffer is blocked.
- Applies consistently to:
  - public listing availability filtering (`MarketplaceCatalogService.list`)
  - quote availability (`MarketplaceCatalogService.quote`)
  - booking creation re-check (`MarketplaceBookingService.assertAvailable`)
  - listing availability endpoint (`MarketplaceListingsService.availability`)
- `facets` returns `bookingBufferMinutes` so the UI shows the exact active buffer.

## 3. UI picker

- `TimestampRangePicker` replaces the ad-hoc calendar/time blocks in:
  - the desktop filter drawer,
  - the mobile filter sheet,
  - the trip-mode search shell.
- Contains:
  - `CalendarPopover` date range (unchanged accessible contract),
  - **Pickup time** + **Return time** (`<input type="time">`, IST) shown when `duration=hourly` or when both from/to dates are chosen,
  - inline `role="alert"` validation error when the window is invalid,
  - buffer disclosure: `A {N}-min turnaround buffer is automatically applied between bookings (cleaning/travel). Times in IST.`
- Active chips include `Pickup HH:mm` / `Return HH:mm` with individual remove buttons; removing restores filters/API calls.
- Existing hourly flow (`duration=hourly` reveals `Pickup time`; clearing duration hides time inputs) remains compatible.

## 4. Verification evidence (19 Dec 2026)

| Check | Result |
|---|---|
| Backend `npx jest --runInBand booking-buffer` | **8 tests passed** (env parsing/clamp, buffer before/after/exact boundary, blocked-date + busy reporting, catalog list block/allow with env override, malformed/equal timestamps 400, facets buffer, legacy date-only) |
| Backend `npx jest --runInBand marketplace` | **30 suites / 237 tests passed** |
| Backend `npm run build` | exit 0 |
| Frontend `npx vitest run booking-window.test.ts search-state.test.ts` | **21 tests passed** |
| Frontend `npm test` | **35 files / 160 tests passed** |
| Frontend `npx tsc --noEmit` | exit 0 |
| Playwright `e2e/ui-marketplace-timestamp-buffer.spec.ts` (desktop-chrome, route-mocked API) | **2 passed** — pickup/return times persist in URL + IST timestamps reach list/facets requests, invalid 18:00→09:30 shows error + no from/to API filter, buffer note shows 60-min, chips removable; buffered 09:30 slot excluded/empty state then pickup moved to 11:00 returns card |
| `node scripts/quality-gate.mjs static` | 3/3 gates green |

## 5. Notes / next

- Chunk 1.7 (trust/readiness chips + trust facets) is next; chunk 1.9 adds road-ETA ranking/caching.
- Backend busy intervals come from active marketplace bookings for the listing (`scheduledAt + estimatedHours`), unchanged; buffer is additive and env-configurable without data migration.
