# Phase 11 — Fleet asset master and class depth

Date: 20 Nov 2026

## Implemented

### Asset class registry

- Confirmed server-side registry validation for all classes:
  - car
  - bike
  - threeWheeler
  - tempo
  - bus
  - truck
  - trailer
  - jcb
  - crane
  - equipment
- Vehicle create/update continues to validate class-specific `attrs` against the registry schema
- Added class-aware project-site enforcement when a class field marks `siteRequired`
- Class default meter type is now applied in the vehicle form
- Added **Asset Classes** page and **Asset Class Detail** page:
  - Class fields and types
  - Required vs optional fields
  - Enums, min/max and max-length rules
  - Required compliance documents
  - Operator qualifications
  - Rate units
  - Default booking template
  - Assets currently in the class
- Added Fleet navigation link to Asset Classes

### Vehicle form and specifications

- Vehicle form now includes **Project site**
- Meter type automatically follows the selected class registry default
- Engine-hours field remains available for non-car/non-bike assets
- Specifications tab now shows:
  - Asset class
  - Meter type
  - Odometer or engine hours
  - Project site
  - All class-specific attributes
  - Existing fuel, transmission, seats, luggage and variant fields
- Asset photo gallery and document upload flows remain available
- Vehicle documents support type, number, expiry and private file reference

### Lifecycle and transfer

- Vehicle schema now stores a lifecycle timeline
- Added `POST /vehicles/:id/transfer`
- Transfer supports branch and project-site moves
- Transfer is blocked when:
  - Asset is on trip
  - Asset is in maintenance
  - Active bookings exist
  - Active rides exist
  - Target branch is invalid or inaccessible
  - Project site belongs to a different branch
- Transfer writes a lifecycle entry with actor, time, from/to branch, from/to site and reason
- Transfer writes an audit-log entry
- Retirement now writes a lifecycle entry and audit entry
- Added **Lifecycle & Transfer** tab to vehicle detail:
  - Transfer form
  - Lifecycle timeline

## Honest boundaries

These remain external or require operational data:

- RTO/VAHAN document verification
- GPS/OBD device provisioning and telematics certification
- Physical asset handover signatures and depot acceptance
- Legal review of asset transfer/retirement policy
- Staging UAT for every class with real registry customisations
- Bulk migration of legacy asset rows

## Files

- `src/fleet/schemas/vehicle.schema.ts`
- `src/fleet/fleet.service.ts`
- `src/fleet/fleet.controller.ts`
- `car-rental-frontend/src/features/fleet/components/VehicleForm.tsx`
- `car-rental-frontend/src/features/fleet/components/VehicleSpecs.tsx`
- `car-rental-frontend/src/features/fleet/components/VehicleLifecyclePanel.tsx`
- `car-rental-frontend/src/features/fleet/pages/AssetClassesPage.tsx`
- `car-rental-frontend/src/features/fleet/pages/VehicleDetailPage.tsx`
- `car-rental-frontend/src/features/fleet/types.ts`
- `car-rental-frontend/src/app/router.tsx`
- `car-rental-frontend/src/app/nav.ts`
- `openapi.json` regenerated

## Verification

- Backend build: green.
- Backend tests: **22 suites / 95 tests passed**.
- Frontend build: green.
- Frontend tests: **3 files / 11 tests passed**.
- OpenAPI contract: **479 paths**, **17 critical routes verified**.

## Phase 11 exit

Code-side complete. Each supported asset class has a validated form, detail view, class-specific fields, meter/site handling, photo/document surfaces, and a transfer/retirement lifecycle. Remaining acceptance is class-by-class staging UAT and external RTO/telematics verification.

## Notes

Phase 8 was open when this report was written; its later code-side baseline is `PHASE-8-DRIVER-SAFETY-2026-11-20.md`.
