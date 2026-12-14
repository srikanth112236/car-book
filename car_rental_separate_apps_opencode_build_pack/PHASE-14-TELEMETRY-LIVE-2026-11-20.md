# Phase 14 — Telemetry and live operations

Date: 20 Nov 2026

## Implemented

### Device registry

- Added telematics device registry with:
  - Vehicle assignment
  - Device ID and serial number
  - Protocol: webhook, OEM TLS, MQTT or OBD
  - Provider, firmware and SIM fields
  - Active/inactive/retired status
  - Hashed device secret
  - Last-seen timestamp
- Added CRUD endpoints under `/telematics/devices`
- Added device-token ingestion at `POST /telematics/device-ingest`
- Device IDs are globally unique to prevent cross-tenant routing
- Existing authenticated staff ingestion remains at `POST /telematics/ingest`

### Position and meter ingestion

- Position ingestion now supports:
  - Latitude/longitude
  - Speed
  - Odometer
  - Engine hours
  - Fuel level percentage
  - Fuel litres
  - Ignition state
  - Provider and raw payload
- Odometer and engine hours only move forward on the vehicle record
- Latest telematics snapshot is written back to the vehicle
- Positions are retained with the existing 180-day TTL index

### Geofence and alert rules

- Added geofence registry with circular and polygon support
- Added configurable alert rules:
  - Overspeed km/h
  - Idle minutes
  - Fuel-drop percentage
  - Geofence alerts on/off
  - Immobilizer alerts on/off
- Alert evaluation on ingest covers:
  - Overspeed
  - Idle with ignition on
  - Fuel drop
  - Geofence enter
  - Geofence exit
- Added alert list, acknowledge and resolve APIs
- Alerts are deduplicated for the same vehicle/type within 30 minutes

### Immobilizer

- Added `POST /vehicles/:id/immobilizer`
- Queues `immobilize` or `restore` commands
- Records device, requester, reason and provider-reference fields
- Creates a critical/info alert and audit entry
- UI clearly states that device/provider acknowledgement is required before the vehicle is actually immobilized

### Live map, replay and scoring

- Added live map endpoint returning the latest position per visible vehicle, plus open alert counts
- Added trip replay endpoint with time-range positions and approximate distance
- Added asset and driver telematics scores for a configurable period
- Added **Telematics & Live Operations** page with:
  - Live asset cards and map links
  - Open alert queue
  - Device registry
  - Geofence setup
  - Alert-rule editing
  - Trip replay
  - Asset/driver scores
  - Immobilizer/restore actions

### Customer visibility

- Existing customer/public tracking reads the latest telematics position for the assigned vehicle
- Live position and retention behavior remain scoped by signed booking token

## Honest boundaries

These remain external or require device/provider work:

- Real OEM/TLS/MQTT broker credentials and certificates
- Physical telematics device installation and SIM provisioning
- Provider-side immobilizer acknowledgement and hardware relay
- Cellular coverage gaps and offline buffering validation
- Legal/DPDP retention review and consent wording
- Production alert-volume tuning and 10× load test

## Files

- `src/fleet/fleet-ops.service.ts`
- `src/fleet/fleet-ops.controller.ts`
- `src/fleet/fleet.module.ts`
- `src/fleet/schemas/telematics-device.schema.ts`
- `src/fleet/schemas/telematics-alert.schema.ts`
- `src/fleet/schemas/telematics-rule.schema.ts`
- `src/fleet/schemas/geofence.schema.ts`
- `src/fleet/schemas/telematics-command.schema.ts`
- `src/fleet/schemas/telematics-position.schema.ts`
- `car-rental-frontend/src/features/fleet/pages/TelematicsPage.tsx`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **495 paths**, **17 critical routes verified**.

## Phase 14 exit

Code-side complete. Live position, alerts, device registry, geofences, replay, scoring and guarded immobilizer commands are available to dispatch; customer tracking already consumes the same latest position. Physical device/provider onboarding and production load evidence remain external.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.
