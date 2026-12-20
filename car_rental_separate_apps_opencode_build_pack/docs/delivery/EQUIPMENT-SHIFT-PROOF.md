# Commercial Equipment Shift Proof (Chunk 6.4)

Status: Chunk 6.4 implemented and verified (19 Dec 2026).

Scope: hour-meter start/end photo proof + readings, operator/attachment verification, shift log, geofence-backed idle/waiting timers from location pings, hour-meter mismatch/rollback detection, and deterministic dispute evidence bundle generation for commercial/heavy equipment (`jcb`, `crane`, `equipment`). Built as a new `EquipmentShiftsModule` (`src/fleet/equipment-shifts/`) with new manifest collection `equipmentshifts`; self-drive/chauffeur booking flows are unchanged.

## 1. Components

- `src/fleet/equipment-shifts/equipment-shift.rules.ts`: pure rules for equipment class/asset gate, env clamps, operator/attachment checks, hour-meter photo/reading normalization, geofence snapshot/circle-polygon containment (haversine + ray casting), ping normalization, geofence-backed idle/waiting/window activity computation, hour-meter summary (rollback/mismatch), shift log normalization, deterministic evidence bundle builder (`canonicalJson` + SHA-256).
- `src/fleet/equipment-shifts/schemas/equipment-shift.schema.ts`: `EquipmentShift` model mapped to manifest collection `equipmentshifts` (4 indexes).
- `src/fleet/equipment-shifts/equipment-shifts.service.ts`: `EquipmentShiftsService` (`startShift`, `recordPing`, `appendLog`, `endShift`, `getShift`, `listShifts`, `getEvidenceBundle`, `uploadHourMeterPhoto`).
- `src/fleet/equipment-shifts/equipment-shifts.controller.ts`: `/api/v1/equipment-shifts` routes (feature `assetClasses10`, staff bearer).
- `src/fleet/equipment-shifts/equipment-shifts.module.ts`: models `EquipmentShift`, `Booking`, `Vehicle`, `Geofence`; imports `UploadsModule`; registered in `AppModule`.
- Manifest: adds `equipmentshifts` collection with `ux_equipmentshifts_shift_id`, `ix_equipmentshifts_company_booking`, `ix_equipmentshifts_company_vehicle_status`, `ix_equipmentshifts_company_site_status` -> **36 collections / 99 indexes / 135 ops**; rollback check OK.

## 2. Routes (`/api/v1/equipment-shifts`)

| Method | Path | Permission | Purpose |
|---|---|---|---|
| POST | `/photo` | `inspection.manage` | Upload hour-meter proof photo (multipart `photo`, max 8 MB, JPEG/PNG/WebP magic bytes, private `handover` storage, SHA-256 `imageHash`) |
| POST | `/` | `inspection.manage` | Start shift: hour-meter start photo/reading, operator/attachment checks, optional `geofenceId` + `location`, notes |
| GET | `/` | `inspection.view` | List tenant shifts (`?bookingId=&vehicleId=&status=&branchId=`) |
| GET | `/:id` | `inspection.view` | Shift detail with pings/activity/shift log/hour-meter |
| POST | `/:id/pings` | `inspection.manage` | Record location/activity ping; updates geofence-backed idle/waiting timers |
| POST | `/:id/log` | `inspection.manage` | Append operator shift log entry (`work|idle|waiting|break|breakdown|maintenance|note|operator_check|attachment_check`) |
| POST | `/:id/end` | `inspection.manage` | End shift: hour-meter end photo/reading, optional final `location` + `logEntries` + `endNotes`; computes timers/mismatch and stores evidence bundle hash |
| GET | `/:id/evidence-bundle` | `inspection.view` | Deterministic dispute evidence bundle (hashes/pings/logs/photos/geofence/timers/integrity) |

`:id` is the public `shiftId` (`eshift_<base36time>_<random>`). Upload returns `{ fileRef, url, mimeType, sizeBytes, fileName, imageHash, capturedAt, uploadedAt }`; raw bytes are never stored in Mongo.

## 3. Start validation

- Booking must exist in the tenant/branch, not be `Completed|Cancelled|No Show|Refunded` (`404 BOOKING_NOT_FOUND`, `409 EQUIPMENT_BOOKING_CLOSED`).
- Vehicle must exist (`404 VEHICLE_NOT_FOUND`); asset class must be hour-metered commercial equipment `jcb|crane|equipment` (`400 EQUIPMENT_SHIFT_NOT_APPLICABLE`).
- Only one open shift per booking or vehicle (`409 EQUIPMENT_SHIFT_ALREADY_OPEN` with `existingShiftId`).
- Operator check: `operator: { name (2-120 chars), id?, phone?, licenceNumber?, verified: true }`; missing/unverified -> `400 EQUIPMENT_OPERATOR_CHECK_FAILED`.
- Attachment check: `attachment: { name (2-160 chars), id?, verified: true }`; missing/unverified -> `400 EQUIPMENT_ATTACHMENT_CHECK_FAILED`.
- Hour-meter start proof: `hourMeterStartReading` non-negative number rounded to 3dp (`400 EQUIPMENT_HOUR_METER_READING_INVALID`), `startReading >= vehicle.engineHours` when vehicle has recorded hours (`400 EQUIPMENT_HOUR_METER_ROLLBACK`), `hourMeterStartPhoto: { fileRef, imageHash?, capturedAt? }` required (`400 EQUIPMENT_HOUR_METER_PHOTO_REQUIRED` / `EQUIPMENT_HOUR_METER_PHOTO_INVALID`; `imageHash` 64-char SHA-256 when provided).
- Geofence snapshot: optional `geofenceId` must resolve to an active tenant `Geofence` (`400 EQUIPMENT_GEOFENCE_NOT_FOUND`); snapshot stores `{ geofenceId, name, type, centerLat/centerLng/radiusM | points }`; invalid circle/polygon -> `400 EQUIPMENT_GEOFENCE_INVALID`. Circle radius 1-100000 m, polygon requires 3+ points.
- If `location` provided it is stored as `startLocation` and as the first ping (`source: 'start'`, default `moving:false, engineOn:true`).
- Creates shift `status: 'open'`, `shiftLog` with system `shift_started` entry (hour-meter reading), initial activity summary, audit `equipment.shift.started`.

## 4. Pings, geofence-backed idle/waiting timers, shift log

Ping `{ at?, lat, lng, moving?, engineOn?, speedKph? }`:
- `lat`/`lng` valid; `at` ISO (default server now) must be `>= startedAt` (`400 EQUIPMENT_PING_BEFORE_START`) and not more than 5 min in future (`400 EQUIPMENT_PING_INVALID`); moving derives from explicit `moving`, else `speedKph > 2` (default stationary); `engineOn` defaults true; max 2000 pings/shift (`400 EQUIPMENT_PING_LIMIT_EXCEEDED`).
- Pings are sorted by `at`; closed shifts reject new pings/log/end (`409 EQUIPMENT_SHIFT_ALREADY_CLOSED`).

Activity computation (`computeShiftActivity`): interval between consecutive pings is classified by the previous ping's state against the shift's geofence snapshot:
- Moving (`moving=true`): `movingSeconds += dt`.
- Stationary outside geofence (`geofence configured && point outside`): `waitingSeconds += dt`, `outsideGeofenceSeconds += dt`.
- Stationary engine-on inside geofence (or anywhere when no geofence configured): `idleSeconds += dt`.
- Stationary engine-off on site: no timer accrual.
- Any interval with previous ping outside geofence adds `outsideGeofenceSeconds`.
- Contiguous idle/waiting intervals merge into `idleEpisodes` / `waitingEpisodes` `{ startedAt, endedAt, durationSec, thresholdExceeded, geofenceId }`; `thresholdExceeded` when duration >= `EQUIPMENT_IDLE_THRESHOLD_MIN` minutes. Summary: `idleThresholdExceeded`, `waitingThresholdExceeded`, `idleTimerExceeded`, `lastActivity` (`moving|idle|waiting|engine_off|unknown`), `lastInsideGeofence`, `idleTimerStartedAt`, `waitingTimerStartedAt`.

Shift log:
- `POST /:id/log` body `{ at?, type?, note? (<=1000 chars), hours? (0-24) }`; valid timestamp window `[startedAt, now]`; invalid -> `400 EQUIPMENT_SHIFT_LOG_INVALID`; stores `{ at, type, note?, hours?, source:'operator', recordedBy }`; audit `equipment.shift.log_appended`; response `{ success, shiftId, entry, entriesCount }`.
- `end` accepts up to 200 `logEntries` normalized the same way, then appends system `shift_ended` entry with end hour-meter reading.

## 5. End shift, hour mismatch, evidence bundle

- End requires `hourMeterEndReading` and `hourMeterEndPhoto` (`EQUIPMENT_HOUR_METER_READING_INVALID` / `EQUIPMENT_HOUR_METER_PHOTO_REQUIRED|INVALID`).
- `endReading < startReading` -> `400 EQUIPMENT_HOUR_METER_ROLLBACK { startReading, endReading }`.
- `hoursUsed = round3(endReading - startReading)`, `elapsedHours = round3((endedAt - startedAt)/3600000)`, `toleranceHours = EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H` (default 0.25, clamp 0-2); if `hoursUsed > elapsedHours + toleranceHours` -> `400 EQUIPMENT_HOUR_MISMATCH { startReading, endReading, hoursUsed, elapsedHours, toleranceHours, mismatchHours }`; failed end leaves shift open, vehicle hours untouched and no bundle hash stored.
- Optional end `location` appends a final ping (`source:'end'`, default `moving:false, engineOn:false`), so the interval since the previous ping is classified before closing; `endLocation` stored.
- On success: status `completed`, `endedAt`/`endedBy`, `hourMeter` summary (start/end readings, hoursUsed, elapsedHours, toleranceHours, mismatch:false, startPhoto/endPhoto, ISO timestamps), final activity, shift log, `evidenceBundleId`, `evidenceBundleHash`, `bundleGeneratedAt`; vehicle `engineHours` advanced when end reading is higher; audit `equipment.shift.ended` (no raw bytes, includes hours/idle/waiting/bundle hash).

Dispute evidence bundle (`GET /:id/evidence-bundle`):
- Deterministic canonical JSON signed/hashed with SHA-256 (`buildEquipmentShiftEvidenceBundle`); `contentHash` independent of `generatedAt`/bundleId so the stored hash is reproducible.
- Contains `bundleId` (`eshb_<shiftId>_<hash12>`), `generatedAt` (stored `bundleGeneratedAt` for completed shifts), `kind: 'equipment_shift_evidence_bundle'`, shift/company/booking/bookingNumber/vehicle/assetClass/projectSite/status/start-end timestamps+actors, operator/attachment checks, geofence snapshot, hourMeter block (readings/hours/tolerance/photos), activity summary (timers + episodes), full `shiftLog`, normalized `pings`, `startLocation`/`endLocation`, notes, and `integrity { algorithm:'sha256', canonical:'sorted-json', contentHash, storedHash, matchesStored }`.
- `matchesStored` is `true` when stored `evidenceBundleHash` equals recomputed contentHash; open shifts produce a deterministic contentHash with `storedHash: null, matchesStored: null`.

## 6. Env

Added to `.env.example` / `ENV-CHECKLIST.md`:
- `EQUIPMENT_IDLE_THRESHOLD_MIN` (default `5`, clamp 1-120)
- `EQUIPMENT_HOUR_MISMATCH_TOLERANCE_H` (default `0.25`, clamp 0-2)

## 7. Contracts / schema

- Manifest: new collection `equipmentshifts` + 4 indexes -> **36 collections / 99 indexes / 135 ops** (was 35/95/130); `delivery-migrations.js plan` / `rollback-check` OK.
- Delivery OpenAPI unchanged: **103 routes / 90 paths / 125 schemas**; lint 84 required routes OK; frontend delivery types regenerated (no route/schema changes). New legacy controller routes are not in `delivery-route-manifest.ts`.

## 8. Verification (Chunk 6.4)

- `npx jest --runInBand src/fleet/equipment-shifts`: **1 suite / 8 tests passed**:
  - env/class/operator/attachment/hour-meter validation rules; circle + polygon geofence containment/snapshots; geofence-backed idle/waiting timers, threshold episodes, no-geofence fallback and ping normalization; hour-meter rollback/mismatch/tolerance and shift-log validation; schema/index alignment with manifest + controller route/permission metadata;
  - photo upload magic-byte/size/hash/private storage; full flow: start (operator/attachment/hour-meter photo/reading/geofence/start ping), ping progression with idle/waiting/moving timer assertions, operator log append, end with hour-meter/end photo/log entries, vehicle engine-hours advance, audit, deterministic evidence bundle (contentHash/matchesStored/stored hash, pings, logs, geofence, timers, photos, notes), closed-shift guards and list;
  - invalid starts (non-equipment class, failed operator/attachment, missing/invalid photo/reading, rollback, missing geofence, closed booking, already-open shift), ping time travel/validation/log guards, hour mismatch preserving open shift/vehicle hours, rollback/missing end photo rejection, and end with final location ping.
- Regression `npx jest --runInBand src/fleet src/inspections src/bookings/booking-state.service.spec.ts`: **14 suites / 90 tests passed**.
- Full delivery platform regression `npx jest --runInBand delivery`: **41 suites / 428 tests passed**.
- `npm run build`: exit 0; ESLint clean on new/modified files.
- `node scripts/delivery-migrations.js plan` / `rollback-check`: **36 collections / 99 indexes / 135 ops**, rollback OK.
- `npm run openapi:delivery:check`: exit 0 — 103 routes / 90 paths / 125 schemas.
- Frontend `npx tsc --noEmit`: exit 0; static quality gate: **3/3 green** (no frontend edits in this chunk).

## 9. Deferred / open items

- Equipment operator mobile/PWA UI (photo capture, ping background tracking, shift log form) is not added in this backend-focused chunk; the APIs are ready.
- Telematics device ingestion could feed `POST /equipment-shifts/:id/pings` in a later integration; current endpoint accepts operator/app pings.
- Truck/trailer remain km-metered asset classes with existing handover odometer flows; this chunk covers hour-metered commercial equipment (`jcb`, `crane`, `equipment`).
