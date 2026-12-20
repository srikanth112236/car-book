# Marketplace E2E matrix

Date: 17 Dec 2026

Layers: **B** = backend spec (jest), **F** = frontend build/type test, **G** = guard-coverage spec, **M** = manual UAT (see launch gates).

## Role x area

| Role | Seller workspace | Listings | Bookings | Money | Trust | Evidence |
|---|---|---|---|---|---|---|
| SUPERADMIN | all sellers | moderate all | view | all settlements | decide disputes | B: marketplace-lifecycle, listings, ledger, trust; G |
| SUPPORT_ENGINEER | review KYC | view | view | read | respond | G + matrix doc |
| BILLING_MANAGER | - | - | - | generate/approve | - | B: ledger; G |
| SALES_PARTNER | - | - | - | referral only | - | existing partner specs |
| TENANT_ADMIN | opt-in, sub-vendors | own + sub | own | statement | own | B: lifecycle, listings |
| STAFF | - | granted | granted | - | - | G |
| SALES_EXECUTIVE / REP | - | - | leads | - | - | existing specs |
| DRIVER | - | - | assigned trip | - | evidence | existing driver specs |
| CUSTOMER | - | - | book public | receipt | review/dispute | B: catalog (booking), trust |
| VENDOR_ADMIN | own seller | full CRUD | inbox actions | earnings | reply/respond | B: lifecycle, listings, catalog, trust |
| VENDOR_STAFF | own seller | view | inbox | - | - | B: isolation; G |

## Seller types x critical flows

| Flow | tenant | sub_vendor | independent | Evidence |
|---|---|---|---|---|
| Sign up / opt-in | tenant-enable | parent creates | public register | B: lifecycle |
| KYC -> approval | yes | yes | yes | B: lifecycle |
| Listing create/publish | yes | yes | yes | B: listings |
| Public search/quote | yes | yes | yes | B: catalog |
| Book + inbox | yes | yes | yes | B: catalog |
| Ledger/settlement | yes | yes | yes | B: ledger |

## Asset classes

Backend accepts every taxonomy class (`car`, `bike`, `threeWheeler`, `tempo`, `bus`, `truck`, `trailer`, `jcb`, `crane`, `equipment`) on listings - tested with `truck` and rejected `spaceship`. Public quote pricing is class-independent (rate-based).

## Known gaps (not hidden)

- Automated browser E2E is now wired into CI via the continuous quality gate: `ci.yml` runs the marketplace smoke and `.github/workflows/quality-gate.yml` runs the full marketplace Playwright suite nightly; see `docs/QUALITY-GATE.md`. `ui-marketplace-portal-checkout.spec.ts` covers signed-in customer listing/ride checkout, portal visibility and tenant-admin booking lookup/detail. `ui-marketplace-location-search.spec.ts` covers the country/state/city JSON location catalog (`countries.json`, `states.json`, `cities.json` with 36 states/UTs and 170 cities plus local localities/outskirts), search suggestions in the main combobox and trip From/To comboboxes, and state/country/area filters end to end. `ui-marketplace-pincode-loading.spec.ts` covers the 19,586-PIN India directory (urban/semi-urban/rural), pincode suggestions and listing filtering, the 1.5s full-screen search overlay, and skeleton loaders for listings, suggestions, listing detail and ride detail. See `docs/MARKETPLACE-PINCODE-DATA.md` for the pincode data source and classification heuristic.
- Class-specific marketplace checkout fields are collected and persisted for truck (consignor, consignee, load type), bus (passenger manifest) and JCB/crane/equipment (project site); safe defaults apply only if omitted.
- Realtime seller rooms await the sellerId claim.
- Payment order creation for marketplace bookings (Wave E boundary) is not wired into the public flow.
