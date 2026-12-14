# Full-Fleet Management + Multi-Branch Architecture — Complete Implementation Plan

**Date:** 19 November 2026  
**Scope:** Audit §7 (Full-fleet management) plus the multi-tenant / multi-branch / per-branch variation requirements.  
**Target:** One platform where an Account owns multiple Workspaces (businesses); each Workspace owns multiple Branches; each Branch can run a different fleet mix, rate card, tax profile, compliance rules, operating hours and workflows — with strict data isolation.

---

## 1. Objective

Build a complete, secure fleet operating system for:

- Cars / SUVs / sedans (self-drive and chauffeur)
- Bikes / scooters
- Auto / three-wheelers
- Tempo / Traveller
- Bus / Coach
- Truck / Lorry
- Trailer / Container
- JCB / Excavator
- Crane
- Other equipment (roller, paver, mixer, boom lift, ambulance, tractor, tanker)

With:

1. Account → Workspace → Branch hierarchy.
2. Per-branch configuration (assets, rates, tax, compliance, hours, deposit, invoice series, feature flags).
3. Per-asset-class booking, pricing, availability, dispatch, compliance, maintenance and reporting.
4. Hard tenant + branch isolation.
5. Frontend, backend, database, migrations, tests and deployment.

---

## 2. What already exists (baseline after remediation)

| Area | Existing foundation |
|---|---|
| Tenancy | `companyId` on all operational collections; JWT/tenant lifecycle guards; branch fences in `scope.util.ts` |
| Multi-business | Account/Workspace membership model, workspace picker, `switch-workspace`, workspace switcher |
| Branches | `Branch` schema with `invoicePrefix`, `timezone`, `gstin`, `stateCode`; branch selector and branch store |
| Fleet | `assetClass`, `ownership`, `meterType`, `engineHours`, `attrs`, `compliance`, `depositAmount`, `financials`, `telematics` on Vehicle |
| Catalogue | Server-persisted `vehiclecategories` and `vehiclefeatures` |
| Pricing | Package rate units (`hour/day/month/km/ton/lift`), minimum units, mobilisation fee |
| Compliance | Structured compliance fields + 6-hour expiry sweep for vehicles/drivers |
| Maintenance | Work orders (create/list/update/complete), vehicle downtime status |
| Quotas | Vehicle/driver/staff/branch entitlements enforced |

This plan extends that foundation; it does not rebuild it.

---

## 3. Target architecture

```
Account (paying client)
  └── Workspace (business / tenant / companyId)
        └── Branch (depot / city / yard)
              ├── Asset (car, bus, truck, JCB, crane…)
              ├── Operator / Driver
              ├── Rate Card + Booking Template
              ├── Compliance Profile
              ├── Work Orders / Fuel / Tyres
              └── Bookings / Contracts / Invoices
```

### 3.1 Configuration resolution (the core of per-branch variation)

Every operational decision resolves through one hierarchy:

```
Platform default
  → Workspace default
    → Branch override
      → Asset class default
        → Asset-specific override
```

Implemented by a single `ConfigResolver` service:

```ts
resolve({
  companyId,
  branchId,
  assetClass,
  assetId?,
  key: 'operations' | 'finance' | 'compliance' | 'pricing' | 'dispatch' | 'features'
})
```

Rules:

- A branch may **inherit** or **override** each section.
- UI shows Inherit / Override toggles with the effective value.
- Cache keyed by `companyId:branchId:assetClass`; invalidated on any config save.
- No service reads raw company settings directly for branch-scoped behaviour.

### 3.2 Branch configuration document

`branchconfigs` (one per branch):

```ts
{
  companyId, branchId,
  identity: { legalName, gstin, stateCode, address, logoUrl, invoicePrefix },
  operations: {
    timezone, openTime, closeTime, weeklyOff,
    bookingBufferMinutes, turnaroundMinutes,
    maxAdvanceDays, minRentalHours,
    allowSelfDrive, allowChauffeur, allowOutstation, allowInterstate
  },
  assetClasses: ['car','bike','bus','truck','jcb','crane'],
  classDefaults: {
    car:  { rateCardId, depositAmount, minUnits, complianceTemplateId, operatorRequired:false },
    bus:  { rateCardId, depositAmount, minUnits, complianceTemplateId, operatorRequired:true, manifestRequired:true },
    jcb:  { rateCardId, depositAmount, minUnits, complianceTemplateId, operatorRequired:true, siteRequired:true }
  },
  finance: {
    taxInclusive, defaultTaxRate, invoiceSeries, paymentTermsDays,
    creditLimit, depositPolicy, cancellationPolicy, lateFeePolicy
  },
  compliance: {
    requiredDocs: {
      car: ['rc','insurance','puc'],
      bus: ['rc','insurance','puc','fitness','permit_contract','speed_governor'],
      truck: ['rc','insurance','puc','fitness','permit_national'],
      jcb: ['insurance','operator_cert','site_safety']
    },
    alertDays: 30,
    blockDispatchOnExpiry: true
  },
  dispatch: {
    autoAssign, requireOperatorQualification, maxTripsPerDriverPerDay, maxDutyHours
  },
  features: { telematics:true, fuelLogs:true, tyreManagement:true, manifests:true }
}
```

### 3.3 Example: one workspace, three very different branches

| Config | Hyderabad | Bengaluru | Pune |
|---|---|---|---|
| Asset classes | Car, Bike | Bus, Tempo | JCB, Crane |
| Pricing | Day + km | Per day, min 250 km | Hourly, min 4 h + mobilisation |
| Deposit | ₹5,000 | ₹10,000 | ₹25,000 |
| Required compliance | RC, insurance, PUC | + fitness, contract permit, speed governor | + operator certification, site safety |
| Tax state | 36 (TS) | 29 (KA) | 27 (MH) |
| Invoice series | HYD-INV | BLR-INV | PUN-INV |
| Operating hours | 24×7 | 06:00–23:00 | 07:00–19:00 |
| Booking template | Self-drive / chauffeur | Route + manifest | Site + hourly |

Same workspace, same login, completely different branch behaviour.

---

## 4. Asset-class registry (metadata-driven, no hard-coded forms)

`assetclassregistry` collection (seeded in code, editable by platform admin):

```ts
{
  code: 'bus',
  label: 'Bus / Coach',
  attrSchema: { /* JSON Schema */ },
  requiredCompliance: ['rc','insurance','puc','fitness','permit_contract'],
  operatorQualification: ['HMV','Bus Badge'],
  bookingTemplate: 'bus_route',
  defaultRateUnits: ['day','km'],
  meterType: 'km',
  active: true
}
```

Validation:

- Backend validates `attrs` against `attrSchema` (AJV) before save.
- Frontend renders the asset form dynamically from the same schema.
- Adding a new asset type is a registry row + schema, not a code rewrite.

### Class attribute matrix (minimum fields)

| Class | Required attributes | Compliance | Operator | Booking unit |
|---|---|---|---|---|
| Car | seats, fuel, transmission, ac, luggage | RC, insurance, PUC | optional | hour/day + km |
| Bike | cc, helmet count, licence class | RC, insurance, PUC | none | hour/day + km cap |
| 3W | passenger/goods, permit type | RC, insurance, permit | badge | short hop / day |
| Tempo | seats, ac, luggage, permit | RC, insurance, PUC, contract permit | HMV + badge | day + min km |
| Bus | seats, layout, ac, route permit, GPS | RC, insurance, PUC, fitness, permit, governor | HMV + bus badge | day + min km, manifest |
| Truck | tonnage, body, axles, payload | RC, insurance, PUC, fitness, national permit | HMV | trip / ton / km |
| Trailer | capacity, coupling, container no. | insurance, fitness, road tax | tractor driver | trip / detention |
| JCB | operating weight, bucket, digging depth | insurance, operator cert, site safety | certified operator | hour, min hours + mobilisation |
| Crane | capacity, boom length, load chart | insurance, road-move permit, operator + rigger cert | certified crew | lift / hour + mobilisation |
| Equipment | type-specific schema | type-specific | certified operator | hour/day |

---

## 5. Booking, pricing and availability per class

### 5.1 Booking templates

`bookingtemplates` (per class, per branch override):

- Required fields, optional fields, documents, checklist.
- Dispatch mode: vehicle + driver, vehicle only, equipment + operator + site.
- State machine per template.
- Inspection/handover template per class.

Examples:

- **Car self-drive:** KYC, deposit, fuel policy, km cap, damage waiver.
- **Chauffeur:** package hours/km, driver batta, night halt.
- **Bus:** route, stops, passenger count, manifest, conductor, permit.
- **Truck:** consignor/consignee, load, tonnage, e-way bill, multiple drops.
- **JCB/Crane:** project site, site contact, minimum hours, mobilisation, operator, diesel, safety checklist.

### 5.2 Rate cards

```ts
RateCard {
  companyId, branchId?, assetClass, customerId?, name,
  taxInclusive,
  rules: [{
    unit: 'hour'|'day'|'week'|'month'|'km'|'ton'|'lift'|'trip',
    baseRate, minUnits, includedUnits,
    slabs: [{ from, to, rate }],
    extraKmRate, extraHourRate, overtimeRate,
    nightHalt, driverBatta, mobilisation, permitFee, toll, parking, waiting
  }]
}
```

Resolution order: customer contract → branch rate card → class default → workspace default.

The server computes every line item; client totals are ignored.

### 5.3 Availability engine

Inputs:

- Active bookings (time window per class).
- Maintenance/downtime blocks.
- Operator shifts and qualifications.
- Project-site deployments.
- Branch turnaround buffer and operating hours.
- Permit/compliance validity.
- Passenger capacity and manifest.

Output: available / conflict list with reasons.

Concurrency: transactional check + slot lock (unique `assetId + startAt`) to prevent double booking.

---

## 6. Fleet operations

### 6.1 Compliance centre

`compliancedocuments` (asset or operator), templates per class/state:

- RC, insurance, PUC, fitness, road tax, permits, speed governor, GPS.
- Driver licence class, badge, medical, police verification, training, operator certification.
- Expiry alerts, renewal tasks, verification workflow.
- Dispatch block when expired or missing (branch-configurable).

### 6.2 Maintenance

- Preventive plans by km/hours.
- Work orders, tasks, parts, labour, vendor, approvals.
- Downtime blocks and auto status transitions.
- Cost per asset / per km / per hour.

### 6.3 Fuel, tyres, telematics

- Fuel logs (litres, amount, odometer, station, receipt) + efficiency.
- Tyre serials, positions, tread, rotation, retread.
- Telematics adapter interface (GPS, odometer, geofence, alerts).
- Breakdown tickets with SLA and vendor.

### 6.4 Asset P&L

Revenue (bookings) − driver cost − fuel − maintenance − tyres − insurance − EMI/depreciation − branch overhead = asset profit, per branch and consolidated.

---

## 7. Multi-tenant, multi-business and branch security

### 7.1 Isolation rules

- Every operational row has `companyId` **and** `branchId`.
- Repository/helper enforces scope; no raw `findById` without tenant check.
- Branch-restricted staff: fail-closed branch fences on every read/write/export.
- Transfers between branches are explicit, approved and audited.
- Workspace switching issues new tokens; no role or branch carries across.
- Consolidated views only for `allBranches`/owner permissions.

### 7.2 Indexing

- `{companyId, branchId, status}` on assets, bookings, work orders.
- `{companyId, branchId, assetClass}` on assets and rate cards.
- Company-unique registration/asset code; branch-unique invoice series.
- `{companyId, branchId, assetId, startAt}` for availability locks.

### 7.3 Security controls

- RBAC + branch ABAC; permission per module.
- Field-level encryption for Aadhaar/PAN/bank; masked by default.
- Signed, tenant-bound media URLs.
- Audit on every mutation and every transfer.
- Rate limits per session/tenant; idempotency on payments/bookings.
- MFA for owners/admins; CSP/HSTS; secrets manager; backups/DR.

---

## 8. Backend plan

New/extended modules:

```
branches/            config resolver, branch guards, transfer service
assets/              asset registry, lifecycle, dynamic validation
asset-classes/       registry + schema management
rate-cards/          cards, rules, resolution
booking-templates/   per-class templates + state machines
availability/        calendar, conflicts, slot locks
compliance/          documents, templates, expiry engine
maintenance/         plans, work orders, parts, vendors
fuel/ tyres/         logs and lifecycle
telematics/          provider adapter
projects/            sites for equipment
operators/           qualifications, shifts, certifications
reports/             branch P&L, class utilisation, compliance, fuel, downtime
```

Key APIs:

```
GET/PATCH  /branches/:id/config
POST       /branches/:id/copy-config
GET        /asset-classes
POST/PATCH /assets
GET        /assets?branchId&assetClass&status
GET        /assets/:id/availability
POST       /assets/:id/transfer
GET/POST   /rate-cards
GET/POST   /booking-templates
GET        /availability?branchId&assetClass&from&to
POST       /bookings (template-validated)
GET/POST   /compliance/documents
GET        /compliance/expiring
GET/POST   /maintenance/plans
GET/POST   /work-orders
POST       /work-orders/:id/complete
GET/POST   /fuel-logs
GET/POST   /tyres
GET        /reports/branch-pnl
GET        /reports/asset-class-utilisation
GET        /reports/compliance-expiry
```

Every route has an explicit permission and branch scope.

---

## 9. Frontend / UI plan

### Navigation

```
Fleet
  ├── Assets
  ├── Asset Classes
  ├── Rate Cards
  ├── Compliance
  ├── Maintenance
  ├── Work Orders
  ├── Fuel & Tyres
  ├── Operators
  ├── Project Sites
  └── Fleet Reports
Settings
  ├── Branches
  │    ├── Identity & Tax
  │    ├── Operations
  │    ├── Asset Classes
  │    ├── Rate Cards
  │    ├── Compliance
  │    ├── Finance
  │    ├── Team
  │    └── Feature Flags
```

### Branch context bar

- Persistent branch selector (`All branches` for owners).
- Branch badge on every page.
- “Inherited from workspace” vs “Overridden at branch” indicators.
- Copy configuration from another branch.

### Dynamic asset form

- Class selector → fields rendered from registry schema.
- Class-specific compliance upload with expiry.
- Meter reading, ownership, vendor, site.
- Validation messages from the same schema as backend.

### Per-class booking wizard

- Template-driven steps (trip/site, customer, asset/operator, pricing, compliance, review).
- Manifest editor for buses.
- E-way bill fields for trucks.
- Site + minimum hours + mobilisation for equipment.
- Availability calendar with conflicts and alternatives.

### Dashboards

- Branch dashboard: fleet mix, utilisation, open work orders, expiring documents, today’s dispatch.
- Consolidated dashboard: branch comparison, P&L, compliance risk.
- Asset 360: bookings, revenue, expenses, compliance, maintenance, meter history.
- Operator 360: duty roster, qualifications, expiries, performance.

---

## 10. Data migration

Additive, no destructive changes:

1. Add `branchconfigs`, `assetclassregistry`, `ratecards`, `bookingtemplates`, `compliancedocuments`, `maintenanceplans`, `fuellogs`, `tyres`, `projectsites`.
2. Backfill:
   - `assetClass='car'` for existing vehicles; map categories to class.
   - Branch config from existing company settings/branch fields.
   - Compliance documents from existing `documents[]`.
   - Rate cards from existing packages.
   - Driver qualifications from licence type.
3. Create indexes in a controlled migration script.
4. Run validation report (missing branchId, invalid class, missing compliance).
5. Feature flags per module; fall back to current behaviour when config is missing.

Rollback: disable flags; additive columns remain harmless.

---

## 11. Testing and acceptance

### Unit

- Config resolver precedence and inheritance.
- Rate engine per unit, slabs, minimums, taxes.
- Availability conflicts, buffers, timezone.
- Compliance blocking and expiry.
- Operator qualification blocking.
- Branch/tenant fences.

### Integration

- Tenant A branch A1/A2 vs Tenant B branch B1/B2.
- Branch-specific config/rates/tax/series.
- Booking per class end-to-end.
- Invoice series and GST state.
- Transfer between branches with audit.

### E2E (Playwright)

- Create workspace → 3 branches → different asset classes.
- Add car in A, bus in B, JCB in C with correct validation.
- Book each class; pricing and availability correct.
- Branch manager sees only their branch; owner sees all.
- Consolidated report matches branch sums.
- Two-tenant/two-branch leakage probes.

### Security

- IDOR, branch spoof, header spoof, cross-tenant files.
- Client price tampering.
- Expired compliance dispatch attempt.
- Permission matrix for every role.
- Rate-limit and audit verification.

### Performance

- 10k assets, 100k bookings, 1k rate rules.
- Calendar/availability p95 < 500 ms.
- Index review and query plans.

---

## 12. Phased delivery (16 weeks, 4–5 engineers)

| Phase | Weeks | Deliverables | Exit gate |
|---|---|---|---|
| 0. Design freeze | 1 | Branch config schema, asset registry spec, rate-card spec, migration map, feature flags | Signed spec + test fixtures |
| 1. Branch variation | 2–3 | `BranchConfig`, resolver, branch settings UI, branch-specific invoice/GST/prefix, branch guards, backfill | Two branches with different tax/rates/series pass tests |
| 2. Asset registry | 4–6 | Asset class registry, dynamic validation/forms, compliance centre, document expiry, operator qualifications | Car/bus/JCB/crane created and validated per class |
| 3. Pricing + booking | 7–9 | Rate cards, templates, availability engine, per-class booking wizards, dispatch | Every class books with correct price/availability |
| 4. Fleet ops | 10–12 | Preventive maintenance, work orders, fuel, tyres, telematics adapter, asset P&L | Downtime blocks availability; P&L reconciles |
| 5. Reporting + UI polish | 13–14 | Branch/consolidated dashboards, reports, exports, branch comparison | Branch and consolidated reports match |
| 6. Hardening + UAT | 15–16 | Security/load tests, migration rehearsal, docs, pilot rollout | All gates green; sign-off |

Solo developer: ~6–7 months; with 2 backend + 2 frontend + QA: ~16 weeks. Phase 1–3 (multi-branch mixed fleet core) is the minimum sellable slice (~9–10 weeks with a small team).

---

## 13. Risks and mitigations

| Risk | Mitigation |
|---|---|
| Schema sprawl per asset class | Registry + JSON Schema, one `Asset` collection |
| Branch config becoming unmaintainable | Inherit/override model, copy-config, validation |
| Cross-branch data leak | Mandatory scoped repository, branch fences, two-tenant E2E |
| Pricing errors | Server-only computation, rate-card tests, audit snapshot |
| Double booking | Transaction + slot lock + conflict API |
| Compliance gaps | Registry-driven required docs + dispatch block + expiry alerts |
| Migration downtime | Additive fields, flags, backfill scripts, rehearsal |
| Large UI scope | Dynamic schema-driven forms, reusable booking wizard |

---

## 14. Definition of done

A feature is complete only when:

1. Backend schema + DTO validation + permissions + branch scope exist.
2. Frontend UI works for owner, branch manager and staff.
3. Tenant + branch isolation tests pass.
4. Unit + integration + E2E tests pass.
5. Migration/backfill is idempotent.
6. Audit logs and error handling exist.
7. Documentation and seed data are updated.
8. Build, type-check, tests and security checks are green.

---

## 15. How I will execute it

1. Work phase by phase in a dedicated git worktree/branch.
2. Add feature flags; keep existing car flows working at every step.
3. Additive schema first; backfill scripts; indexes.
4. Implement backend + tests before the UI for each slice.
5. Run `nest build`, Jest, `tsc`, Vitest and Playwright after every phase.
6. Add two-tenant/two-branch isolation tests in Phase 1 and keep them green.
7. Seed a demo workspace with three branches (cars / buses / equipment) for UAT.
8. Ship a phase only when its exit gate passes; no big-bang release.

---

## 16. Immediate first slice (what I start with)

1. `BranchConfig` schema + resolver + default/override merge.
2. Branch Settings UI with Identity, Operations, Asset Classes, Compliance, Finance tabs.
3. Branch-specific invoice prefix, GST state and rate-card selection.
4. Branch-aware asset creation (class + branch required; inheritance shown).
5. Tests: two branches with different config + two-tenant isolation.

This gives you the multi-branch, per-branch-variation backbone before adding class-specific booking workflows.
