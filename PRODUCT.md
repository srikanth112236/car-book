# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

- **Customers / guests** — people who need a car, bike, auto, tempo, bus, truck, trailer, JCB, crane or equipment for a trip, a day, a week or a month. They browse the public marketplace without an account, compare options, get an upfront quote and book as a guest or signed-in customer.
- **Sellers** — rental companies, partner fleets, owner-operators and sub-vendors (approval-gated) who list vehicles, manage availability, accept or decline bookings and get paid out through the marketplace ledger. Vendor workspaces use `VENDOR_ADMIN` / `VENDOR_STAFF` roles.
- **Tenant teams** — admins, branch managers, fleet managers, booking agents, accountants, dispatchers, sales executives and drivers operating their own fleet-rental business on the platform.
- **Platform team** — SuperAdmin, support engineers, billing managers and sales partners who govern tenants, marketplace trust, settlements and platform billing.

## Product Purpose

WheelHouse Mobility is a multi-tenant fleet rental and mobility platform with a public, multi-seller marketplace. It exists so a customer can find and book any vehicle class from verified partners with transparent pricing, and so rental businesses of any size can list, manage and get paid for their supply on one system. Success means a customer can go from search to confirmed booking in minutes without calling anyone, and a seller can run listings, bookings, availability and payouts from one workspace.

## Positioning

One marketplace spanning ten vehicle classes — car, bike, three-wheeler, tempo, bus, truck, trailer, JCB, crane and equipment — with verified sellers, live availability, upfront GST-inclusive quotes and a booking/ledger/trust pipeline that is the same system the tenant fleet consoles use. Supply is not an afterthought bolted onto a fleet tool: the marketplace is the tenant product's public face.

## Operating Context

- Multi-tenant SaaS: every record is scoped by `companyId`; the public marketplace reads the demo tenant (`comp_demo_seed01`, brand state "WheelHouse Mobility") and supports tenant-slug storefronts at `/t/:slug/marketplace`. Tenant storefronts at `/t/:slug/marketplace` render the tenant brand, contact details, scoped live supply, canonical URL and AutoRental JSON-LD; `GET /public/marketplace/storefront/:slug` and `GET /public/marketplace/sitemap.xml` expose the directory and SEO metadata.
- Public marketplace routes: `/marketplace` (search, segments, results, map, compare), `/marketplace/:id` (listing detail + guest booking), `/marketplace/review`, `/marketplace/dispute`.
- Seller onboarding is approval-gated (KYC, RC and insurance documents before a listing goes live). Trust flags: `verified_seller`, `insured`, `verified_vehicle`, `top_rated`.
- Booking flow: pick dates → upfront quote (days/hours, GST, deposit, optional one-way fee) → guest contact details + consent → instant book (`Pending → Confirmed`) or seller-confirmed request. Payment and handover are arranged directly with the seller after confirmation; no live payment gateway is wired for marketplace bookings.
- Real-time updates run over Socket.IO; every domain event is persisted to the outbox and can fan out to in-app notifications.

## Capabilities and Constraints

- Ten canonical asset classes: `car`, `bike`, `threeWheeler`, `tempo`, `bus`, `truck`, `trailer`, `jcb`, `crane`, `equipment` (source: backend `catalog/taxonomy.ts`).
- Four seller segments in the public marketplace: Rental companies, Partner fleets, Owner-operators (server-backed counts at `GET /public/marketplace/segments`).
- Canonical roles: platform `SUPERADMIN`, `SUPPORT_ENGINEER`, `BILLING_MANAGER`, `SALES_PARTNER`; tenant `TENANT_ADMIN`, `STAFF`, `SALES_EXECUTIVE`, `SALES_REP`, `DRIVER`, `CUSTOMER`, `VENDOR_ADMIN`, `VENDOR_STAFF`. Permission strings are authoritative (tenant owners carry `*`); backend guards enforce, frontend `useCan` is UI-only.
- Rate plan fields exist for hourly, daily, weekly, monthly and trip rates. The marketplace quote currently bills daily first, then hourly, then flat trip; weekly/monthly pricing and duration-mode search are planned, not yet live.
- No native `<select>` or `input[type=date]` on public marketplace surfaces; only the marketplace ui-kit widgets.
- Accessibility contract: visible focus rings, keyboard-operable tabs/calendar/dialogs, focus trapping in modals, reduced-motion support, and stable accessible names relied on by the Playwright suite.
- Money is stored, invoiced and settled in INR (`en-IN` grouping); visitors may switch to a display-only currency via indicative FX, with every converted marketplace surface disclosing that settlement and payment stay INR. GST is shown as a separate line; marketplace tax percent is `MARKETPLACE_TAX_PCT` in the backend catalog service. Dates are date-only keys (`YYYY-MM-DD`); host timezone is UTC+5:30.
- Maps use OpenStreetMap tiles via Leaflet with approximate city-centre coordinates (not exact pickup pins).
- Enterprise reporting: `/admin/marketplace/report` and `/superadmin/marketplace/report` show scoped GMV, commission, seller, asset-class and monthly breakdowns with capability-guarded, audited settlement-currency CSV export.
- Continuous quality gate: `scripts/quality-gate.mjs` runs static contracts, ESLint, backend Jest, frontend Vitest, builds, bundle budget, marketplace Playwright/API/FX suites and runtime health/storefront/sitemap/enterprise probes; `docs/QUALITY-GATE.md` lists grandfathered exceptions and CI wiring.
- Signed-in customer checkout prefills portal identity and links listing/ride bookings to the customer across sellers; tenant admins get company-scoped marketplace booking lookup/detail at `/admin/marketplace/bookings`.
- Known open decisions: WhatsApp two-way chat provider, live payment gateway, dark mode, full i18n.

## Brand Commitments

- Product name in the public UI: **WheelHouse Mobility**; marketplace voice is plain, factual and reassuring ("No payment now", "The seller arranges payment and handover after confirmation").
- Marketplace art direction: warm editorial — paper `#f7f4ee`, card `#fffdf9`, ink `#12201c`, deep emerald `#0f5e4f`, warm borders `#e5dfd3`, Syne display headlines, Lucide line icons. No emoji as structural icons in marketplace chrome.
- Never imply a payment, escrow, insurance guarantee or live tracking that the system does not actually provide.

## Evidence on Hand

- Backend: `car_rental_separate_apps_opencode_build_pack/car-rental-backend` (NestJS, MongoDB/Mongoose, Socket.IO, Jest).
- Frontend: `car_rental_separate_apps_opencode_build_pack/car-rental-frontend` (React 18, Vite, TypeScript, Tailwind, Playwright, Vitest).
- Marketplace design tokens and component styles: `src/features/public/components/marketplace/marketplace.css` and `ui-kit.tsx`.
- Demo data and seeded seller/listing catalogue: `car-rental-backend/scripts/seed-marketplace.js` (12 live listings across four seller types).
- Absent: real vehicle photography (demo listings use icon placeholders), real testimonials, live payment credentials, human UAT sign-off.

## Product Principles

1. **One marketplace, every vehicle class.** Cars, buses, trucks, JCBs and equipment share one catalog, one quote engine and one booking life-cycle; never fork a special-case flow that breaks the others.
2. **Truth before polish.** Copy and UI state must match what the backend can actually do today (e.g. "payment arranged with seller", "approximate map location").
3. **Server decides, UI guides.** Visibility, pricing, permissions and role access are enforced by the backend; the interface reflects that state instead of duplicating logic.
4. **URL is the search state.** Filters, dates, modes and comparisons live in the URL so every search is shareable, back-button safe and alert-ready.
5. **Calm density.** Show only what helps the current decision, reveal detail progressively, and keep one primary action per surface.

## Accessibility & Inclusion

- Target WCAG 2.1 AA for public marketplace flows: keyboard access to all controls, visible focus, labelled form fields with inline errors, sufficient text contrast on warm surfaces, reduced-motion alternatives for transitions and animations.
- Touch targets expand to at least 44px on coarse pointers; inputs use 16px text on touch to prevent iOS zoom.
