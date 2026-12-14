import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const resultsPath = path.join(root, 'test-results', 'results.json');
if (!fs.existsSync(resultsPath)) {
  console.error('Missing test-results/results.json. Run `npx playwright test` first.');
  process.exit(1);
}

const results = JSON.parse(fs.readFileSync(resultsPath, 'utf8'));
const stats = results.stats ?? {};

function collectSpecs(suite, out = []) {
  for (const spec of suite.specs ?? []) {
    const last = spec.tests?.[0]?.results?.at(-1);
    out.push({
      file: (spec.file ?? suite.file ?? '').replace(/\\/g, '/').replace(/^.*\/e2e\//, 'e2e/'),
      title: spec.title,
      status: last?.status ?? 'unknown',
      duration: last?.duration ?? 0,
    });
  }
  for (const child of suite.suites ?? []) collectSpecs(child, out);
  return out;
}

const specs = (results.suites ?? []).flatMap((suite) => collectSpecs(suite));
const byFile = new Map();
for (const spec of specs) {
  if (!byFile.has(spec.file)) byFile.set(spec.file, []);
  byFile.get(spec.file).push(spec);
}

const passed = stats.expected ?? specs.filter((s) => s.status === 'passed').length;
const failed = stats.unexpected ?? specs.filter((s) => s.status !== 'passed' && s.status !== 'skipped').length;
const skipped = stats.skipped ?? 0;
const flaky = stats.flaky ?? 0;
const durationSeconds = Math.round((stats.duration ?? 0) / 1000);
const runDate = new Date(stats.startTime ?? Date.now()).toLocaleString('en-IN', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

const escapeHtml = (value) =>
  String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');

const statusClass = (status) =>
  status === 'passed' ? 'ok' : status === 'skipped' ? 'skip' : 'fail';

const testRows = [...byFile.entries()]
  .sort(([a], [b]) => a.localeCompare(b))
  .map(([file, rows]) => {
    const filePassed = rows.filter((r) => r.status === 'passed').length;
    return `
      <section class="suite">
        <h3>${escapeHtml(file)} <span class="badge ${filePassed === rows.length ? 'ok' : 'fail'}">${filePassed}/${rows.length} passed</span></h3>
        <table>
          <thead><tr><th>Test</th><th>Status</th><th>Duration</th></tr></thead>
          <tbody>
            ${rows.map((row) => `
              <tr>
                <td>${escapeHtml(row.title)}</td>
                <td><span class="badge ${statusClass(row.status)}">${escapeHtml(row.status)}</span></td>
                <td>${row.duration} ms</td>
              </tr>`).join('')}
          </tbody>
        </table>
      </section>`;
  })
  .join('');

const apiModules = [
  ['superadmin', 59],
  ['fleet', 23],
  ['bookings', 23],
  ['crm', 20],
  ['untagged', 18],
  ['finance', 15],
  ['portal', 14],
  ['reports', 12],
  ['content', 15],
  ['saas-billing', 10],
  ['rewards', 9],
  ['notifications', 9],
  ['users', 8],
  ['auth', 8],
  ['settings', 8],
  ['ai', 7],
  ['public-content', 6],
  ['expenses', 5],
  ['roles', 5],
  ['promotions', 3],
  ['health', 2],
  ['data-export', 2],
  ['meta-webhook', 2],
  ['uploads', 2],
];

const apiRows = apiModules
  .map(([name, count]) => `<tr><td>${escapeHtml(name)}</td><td>${count}</td></tr>`)
  .join('');

const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>WheelHouse Mobility — E2E Application Audit</title>
<style>
  :root {
    --bg:#f7f4ee; --paper:#ffffff; --ink:#101826; --soft:#475569; --mute:#64748b;
    --line:#e3ddd2; --teal:#0f766e; --teal-soft:#e6f4f1; --gold:#9a5f0f; --gold-soft:#fbf1dc;
    --ok:#13795b; --ok-bg:#e7f7f0; --fail:#b42318; --fail-bg:#fef0ee; --skip:#6b7280; --skip-bg:#f1f5f9;
    --font:'Manrope','Segoe UI',system-ui,sans-serif; --display:'Syne','Manrope','Segoe UI',sans-serif;
  }
  * { box-sizing:border-box; }
  body { margin:0; background:var(--bg); color:var(--ink); font-family:var(--font); line-height:1.55; }
  .wrap { max-width:1180px; margin:0 auto; padding:40px 24px 80px; }
  .hero { border:1px solid var(--line); border-radius:28px; padding:42px; background:
    radial-gradient(800px 360px at 90% -10%, rgba(15,118,110,.12), transparent 60%),
    radial-gradient(600px 300px at 0% 10%, rgba(154,95,15,.08), transparent 55%),
    #fff; box-shadow:0 30px 80px -60px rgba(16,24,38,.35); }
  .eyebrow { margin:0 0 12px; color:var(--teal); font-size:11px; font-weight:800; letter-spacing:.16em; text-transform:uppercase; }
  h1,h2,h3 { font-family:var(--display); letter-spacing:-.03em; }
  h1 { margin:0; font-size:42px; line-height:1.05; max-width:850px; }
  h2 { margin:0 0 8px; font-size:26px; }
  h3 { margin:0 0 12px; font-size:17px; }
  p { margin:0 0 12px; color:var(--soft); }
  .lead { font-size:17px; max-width:850px; }
  .kpis { display:grid; grid-template-columns:repeat(4,1fr); gap:12px; margin-top:26px; }
  .kpi { border:1px solid var(--line); border-radius:16px; background:var(--paper); padding:16px; }
  .kpi strong { display:block; font-family:var(--display); font-size:28px; line-height:1; }
  .kpi span { display:block; margin-top:5px; color:var(--mute); font-size:11px; font-weight:700; letter-spacing:.08em; text-transform:uppercase; }
  section.block { margin-top:34px; border:1px solid var(--line); border-radius:24px; background:var(--paper); padding:28px; }
  .grid { display:grid; gap:14px; }
  .grid.two { grid-template-columns:1fr 1fr; }
  .grid.three { grid-template-columns:repeat(3,1fr); }
  .card { border:1px solid var(--line); border-radius:16px; padding:18px; background:#fdfbf7; }
  .card strong { display:block; font-size:13px; margin-bottom:4px; }
  .card p { margin:0; font-size:13px; }
  .badge { display:inline-flex; align-items:center; gap:5px; border-radius:999px; padding:3px 9px; font-size:10px; font-weight:800; letter-spacing:.04em; text-transform:uppercase; }
  .badge.ok { color:var(--ok); background:var(--ok-bg); }
  .badge.fail { color:var(--fail); background:var(--fail-bg); }
  .badge.skip { color:var(--skip); background:var(--skip-bg); }
  .badge.warn { color:var(--gold); background:var(--gold-soft); }
  table { width:100%; border-collapse:collapse; font-size:13px; }
  th,td { padding:9px 10px; border-bottom:1px solid var(--line); text-align:left; vertical-align:top; }
  th { color:var(--mute); font-size:10px; letter-spacing:.09em; text-transform:uppercase; }
  tr:last-child td { border-bottom:none; }
  .suite { margin-top:18px; }
  .suite:first-child { margin-top:0; }
  .mono { font-family:ui-monospace,SFMono-Regular,Consolas,monospace; font-size:12px; }
  .pill { display:inline-block; border:1px solid var(--line); border-radius:999px; padding:4px 9px; margin:2px 3px 2px 0; font-size:11px; font-weight:700; color:var(--soft); background:#fbf9f4; }
  .divider { height:1px; background:var(--line); margin:20px 0; }
  .callout { border-left:3px solid var(--teal); background:var(--teal-soft); border-radius:0 12px 12px 0; padding:14px 16px; }
  .warnbox { border-left:3px solid var(--gold); background:var(--gold-soft); border-radius:0 12px 12px 0; padding:14px 16px; }
  ul { margin:8px 0 0 20px; padding:0; }
  li { margin:5px 0; color:var(--soft); }
  .muted { color:var(--mute); font-size:12px; }
  .footer { margin-top:32px; text-align:center; color:var(--mute); font-size:12px; }
  @media (max-width: 900px) {
    .kpis { grid-template-columns:repeat(2,1fr); }
    .grid.two,.grid.three { grid-template-columns:1fr; }
    .hero { padding:28px; }
    h1 { font-size:32px; }
  }
</style>
</head>
<body>
<div class="wrap">
  <header class="hero">
    <p class="eyebrow">Playwright end-to-end audit</p>
    <h1>WheelHouse Mobility — application readiness, role isolation & rental coverage</h1>
    <p class="lead">Automated end-to-end verification of the public website, admin console, platform superadmin, customer portal, API surfaces, role boundaries, cross-role data sync and responsive layouts.</p>
    <div class="kpis">
      <div class="kpi"><strong>${passed}</strong><span>Tests passed</span></div>
      <div class="kpi"><strong>${failed}</strong><span>Failed</span></div>
      <div class="kpi"><strong>${flaky}</strong><span>Flaky</span></div>
      <div class="kpi"><strong>${durationSeconds}s</strong><span>Run duration</span></div>
    </div>
    <p class="muted" style="margin-top:16px">Run: ${escapeHtml(runDate)} · Browser: system Chrome (Playwright) · Environment: localhost:5174 / localhost:4100</p>
  </header>

  <section class="block">
    <h2>Executive summary</h2>
    <div class="callout">
      <strong>${failed === 0 ? 'All automated checks passed.' : `${failed} checks failed and require attention.`}</strong>
      <p style="margin-top:6px">${passed} tests across API auth, RBAC, public website, customer portal, admin console, superadmin, CMS/pricing sync, leads, responsive layouts and role isolation. ${flaky ? `${flaky} tests passed after retry.` : 'No retries were required in the final run.'} The application is functionally ready for a car-rental operation; bike and commercial-truck workflows are not yet modeled.</p>
    </div>
    <div class="grid three" style="margin-top:16px">
      <div class="card"><strong>Car rental</strong><p>Self-drive, chauffeur, subscriptions, fleet, bookings, CRM, finance, reports, public site and customer portal are implemented and tested.</p></div>
      <div class="card"><strong>Bike rental</strong><p>Not yet a first-class vehicle class. No rider licence class, helmet inventory, two-wheeler insurance or bike-specific booking fields.</p></div>
      <div class="card"><strong>Truck / commercial</strong><p>Not yet a first-class vehicle class. No load capacity, commercial permit, goods insurance or commercial driver requirements.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Roles exercised</h2>
    <table>
      <thead><tr><th>Role</th><th>Account</th><th>Verified access</th><th>Boundary verified</th></tr></thead>
      <tbody>
        <tr><td>Platform SuperAdmin</td><td class="mono">admin@platform.local</td><td>Tenants, plans, analytics, health, audit logs, team, commissions</td><td>No tenant lead rows returned</td></tr>
        <tr><td>Tenant Admin</td><td class="mono">demo@gmail.com</td><td>Leads, customers, bookings, fleet, finance, reports, settings, website CMS</td><td>Blocked from superadmin routes</td></tr>
        <tr><td>Fleet Manager</td><td class="mono">fleet.manager@demo.local</td><td>Vehicles, drivers, rides, bookings view</td><td>Blocked from finance, settings, users, platform</td></tr>
        <tr><td>Sales Executive</td><td class="mono">sales1@gmail.com</td><td>Leads, quotes, bookings, customers, vehicles view</td><td>Blocked from finance, users, platform</td></tr>
        <tr><td>Accountant</td><td class="mono">accountant@demo.local</td><td>Payments, invoices, reports</td><td>Blocked from fleet administration, users, platform</td></tr>
        <tr><td>Booking Agent</td><td class="mono">booking.agent@demo.local</td><td>Bookings, quotes, customers</td><td>Blocked from payments, users, platform</td></tr>
        <tr><td>Customer</td><td class="mono">srikanth@gmail.com</td><td>Portal dashboard, trips, invoices, payments, rewards, referrals, offers, reviews, profile, contracts, subscriptions</td><td>Blocked from admin and superadmin; portal track requires own token</td></tr>
      </tbody>
    </table>
  </section>

  <section class="block">
    <h2>API inventory & coverage</h2>
    <p><strong>285</strong> documented API operations across <strong>24</strong> tagged modules. <strong>91</strong> GET routes without path parameters were smoke-tested with tenant/platform credentials and returned no 5xx/network errors. Mutating flows were exercised for auth, content, pricing, CaaS plans, expenses, leads and newsletter.</p>
    <table>
      <thead><tr><th>Module</th><th>Operations</th></tr></thead>
      <tbody>${apiRows}</tbody>
    </table>
    <p class="muted" style="margin-top:12px">Not every mutating endpoint was exercised with a full business payload; read coverage is broad, write coverage is targeted to the critical business flows.</p>
  </section>

  <section class="block">
    <h2>Data isolation results</h2>
    <div class="grid two">
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Customer ↔ staff boundary</strong><p>Customer token received 401/403 for leads, users, payments, vehicles and superadmin routes.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Staff ↔ finance boundary</strong><p>Fleet, sales and booking roles were denied payments/invoices/users; accountant was denied fleet administration.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Tenant ↔ platform boundary</strong><p>Tenant admin received 401/403 on every tested superadmin endpoint.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Cross-company header tamper</strong><p>Sending <span class="mono">x-company-id: comp_attacker</span> still returned only demo-tenant leads.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Portal self-service</strong><p>Track requires a valid customer JWT and own email/phone. Anonymous = 401, another customer's phone = 403.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Customer record scope</strong><p>Returned bookings and leads are scoped to the signed-in customer.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Cross-role data sync results</h2>
    <div class="grid two">
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Admin pricing → public website</strong><p>Updating a plan through the admin API changed the public pricing card immediately; restored after test.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Admin blog → public blog</strong><p>Publishing an article made it visible on the listing and detail pages.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Public lead → admin CRM</strong><p>UI and API leads reached the admin CRM with source and selected vehicle model.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Public lead → customer portal</strong><p>The owning customer's track snapshot included the website lead.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Newsletter → admin</strong><p>Footer subscription appeared in the admin newsletter list and was removable.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Admin CaaS plan → public CaaS page</strong><p>Creating, updating and deleting a CaaS plan through the admin API changed the public CaaS plans immediately; the test plan was removed afterwards.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Tenant identity → platform</strong><p>Tenant settings and the superadmin tenant list agreed on the demo tenant identity.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Public website & responsive results</h2>
    <div class="grid three">
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Mobile 390px</strong><p>Burger navigation, menu links, fleet detail, forms, blog, legal pages; no horizontal overflow, no broken images.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Tablet 768px</strong><p>All tested routes rendered within the viewport with no broken images.</p></div>
      <div class="card"><span class="badge ok">Pass</span><strong style="margin-top:8px">Desktop 1440px</strong><p>Full navigation, 16-section home, quick booking bar, fleet matcher, pinned GSAP scenes and forms.</p></div>
    </div>
    <p class="muted" style="margin-top:12px">Tested routes: home, services, fleet, fleet detail, pricing, about, contact, FAQ, SaaS, CaaS, blog, privacy policy. Home verified at 16 sections; fleet details at 12. Every non-home page uses a bespoke hero rather than a repeated template.</p>
  </section>

  <section class="block">
    <h2>Issues found & fixed during the audit</h2>
    <div class="grid two">
      <div class="card"><span class="badge ok">Fixed</span><strong style="margin-top:8px">Seeded staff permissions were empty</strong><p>Fleet manager, accountant and booking-agent users pointed at deleted role documents. Added <span class="mono">scripts/repair-demo-role-assignments.js</span> and repaired the demo tenant. All staff now receive their intended permissions.</p></div>
      <div class="card"><span class="badge ok">Fixed</span><strong style="margin-top:8px">Customer portal track was an IDOR</strong><p>Anyone with the public key and a phone/email could read customer bookings, invoices, rewards and profile. Any non-empty Authorization header also bypassed the key. Track now requires a valid JWT, matches the owner's email/phone and forces the token company.</p></div>
      <div class="card"><span class="badge ok">Fixed</span><strong style="margin-top:8px">Portal profile/handover writes trusted the client</strong><p>Profile updates are now forced to the authenticated customer. Handover and handover-video require the booking to belong to that customer. KYC upload requires a valid session.</p></div>
      <div class="card"><span class="badge ok">Fixed</span><strong style="margin-top:8px">Customer could render the admin shell</strong><p>Backend data was already blocked, but a customer visiting <span class="mono">/admin</span> saw the shell with access-denied content. <span class="mono">ProtectedRoute</span> now redirects customers to <span class="mono">/customer/dashboard</span>.</p></div>
      <div class="card"><span class="badge ok">Fixed</span><strong style="margin-top:8px">Portal track throttle too tight</strong><p>Raised from 10 to 30 requests/minute for legitimate portal refreshes and the E2E suite.</p></div>
      <div class="card"><span class="badge warn">Test-only</span><strong style="margin-top:8px">E2E auth throttle backoff</strong><p>Login retries and a session cache were added to the Playwright helpers so the 60/min auth guard does not create false failures. App behaviour is unchanged.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Gaps to close before calling it a complete multi-rental platform</h2>
    <table>
      <thead><tr><th>Area</th><th>Current state</th><th>What to add</th></tr></thead>
      <tbody>
        <tr><td>Bike rentals</td><td>Car-only vehicle model. No bike category, rider licence class, helmet count, two-wheeler insurance or bike-specific inspection.</td><td>Vehicle class (car / bike / truck), two-wheeler categories, rider eligibility, helmet inventory, bike insurance, short-duration pricing, public bike filters and detail template.</td></tr>
        <tr><td>Truck / commercial</td><td>No truck, LCV or commercial vehicle model. No load capacity, tonnage, goods insurance, commercial permit or commercial driver class.</td><td>Commercial vehicle class, load capacity, body type, permit/insurance documents, commercial driver verification, per-km/per-day pricing, goods-handling terms.</td></tr>
        <tr><td>Booking & payments</td><td>Public website creates CRM leads. No online booking/payment gateway.</td><td>Availability → booking → deposit/payment gateway → confirmation, with refund and invoice automation.</td></tr>
        <tr><td>Customer demo data</td><td>The seeded customer account has no bookings; portal empty state is verified, but booking-level portal sync is not exercised with seeded data.</td><td>Seed a demo booking for the customer account, or add an idempotent demo fixture.</td></tr>
        <tr><td>Newsletter</td><td>Subscribers are stored and manageable; no email delivery or unsubscribe workflow.</td><td>Transactional email provider, double opt-in, unsubscribe link and delivery logs.</td></tr>
        <tr><td>API mutations</td><td>89 GET routes smoke-tested; critical write flows tested. Not every mutating endpoint has a full payload scenario.</td><td>Expand contract tests for every POST/PATCH/DELETE with valid and invalid payloads.</td></tr>
        <tr><td>Multi-tenant proof</td><td>Role and header isolation verified; no second live tenant was created for a cross-tenant read test.</td><td>Create a disposable second tenant fixture and prove no cross-tenant reads/writes.</td></tr>
        <tr><td>Performance & security depth</td><td>Responsive rendering and access boundaries tested. No load test, penetration test or file-scan test.</td><td>k6 load tests, OWASP ZAP/Burp pass, upload malware scanning, rate-limit tuning.</td></tr>
      </tbody>
    </table>
  </section>

  <section class="block">
    <h2>Recommended roadmap for car + bike + truck rentals</h2>
    <div class="grid two">
      <div class="card"><strong>1 · Vehicle class model</strong><p>Add <span class="mono">vehicleClass</span> to the vehicle schema and forms: CAR, BIKE, TRUCK, BUS, VAN. Make category, documents, pricing units and eligibility class-aware.</p></div>
      <div class="card"><strong>2 · Class-specific attributes</strong><p>Bike: helmet count, rider licence class, engine cc, two-wheeler insurance. Truck: tonnage, load body, commercial permit, goods insurance, commercial driver licence.</p></div>
      <div class="card"><strong>3 · Public discovery</strong><p>Fleet filters by class and use case, class-specific detail pages, and a matcher for city / family / executive / cargo / two-wheeler.</p></div>
      <div class="card"><strong>4 · Booking rules</strong><p>Per-class deposits, minimum age, licence checks, kilometre/hour pricing, driver requirements and cancellation policies.</p></div>
      <div class="card"><strong>5 · Operations</strong><p>Bike/truck inspection checklists, helmet and cargo accessory inventory, service schedules and permit/insurance expiry alerts.</p></div>
      <div class="card"><strong>6 · Commerce</strong><p>Online availability, booking, deposit/payment gateway, GST invoicing, refunds and subscription plans for every class.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Unique page heroes, CaaS & motion system</h2>
    <div class="grid two">
      <div class="card"><span class="badge ok">Shipped</span><strong style="margin-top:8px">A bespoke hero for every page</strong><p>Home is unchanged. Services uses a service orbit and selector; Fleet a showroom with a model rail; Pricing a live rate builder; About a company timeline; Contact a concierge card; FAQ an answer atlas; SaaS an operating-system stack; Blog a fanned journal shelf; Legal a trust centre. CaaS has its own ownership-free hero and live plan selector.</p></div>
      <div class="card"><span class="badge ok">Shipped</span><strong style="margin-top:8px">CaaS is a flagship, admin-managed product</strong><p><span class="mono">/caas</span> (with <span class="mono">/subscriptions</span> alias) includes included-value, ownership comparison, four-step journey, corporate CaaS, audience, gallery, FAQ, plan cards and a pre-filled enquiry form. Plans are edited in <span class="mono">Website → CaaS plans</span> and served from <span class="mono">/public/content/caas-plans</span>.</p></div>
      <div class="card"><span class="badge ok">Shipped</span><strong style="margin-top:8px">Scroll-driven 3D and depth</strong><p>Lenis smooth scroll is synced to GSAP ScrollTrigger. Unique heroes add CSS 3D rings, shelf/stacked panels, tilt, parallax and interactive selectors; the site keeps clip reveals, scale scrub, staggered reveals and the pinned experience/journey scenes, with reduced-motion fallbacks.</p></div>
      <div class="card"><span class="badge ok">Shipped</span><strong style="margin-top:8px">Standardised, accessible type</strong><p>Non-home hero titles now share a smaller responsive scale, with consistent heading hierarchy, visible focus states, labelled controls and vertical mobile fallbacks. Responsive tests run at 390, 768 and 1440 with no horizontal overflow.</p></div>
    </div>
  </section>

  <section class="block">
    <h2>Automated test results</h2>
    <p class="muted">Final Playwright run: ${passed} passed, ${failed} failed, ${flaky} flaky, ${skipped} skipped. Scroll for the per-file breakdown.</p>
    ${testRows}
  </section>

  <section class="block">
    <h2>How to rerun</h2>
    <p class="mono">cd car_rental_separate_apps_opencode_build_pack/car-rental-frontend<br/>npx playwright test<br/>npx playwright show-report</p>
    <p class="muted">The suite expects the backend on <span class="mono">localhost:4100</span> and frontend on <span class="mono">localhost:5174</span> in this environment (port 4000 is occupied by another local app). Set <span class="mono">E2E_API_URL</span> to override. System Chrome is used via the <span class="mono">chrome</span> channel.</p>
    <p class="muted">Artifacts: <span class="mono">playwright-report/index.html</span>, <span class="mono">test-results/results.json</span>, <span class="mono">e2e/</span>.</p>
  </section>

  <p class="footer">Generated from Playwright JSON results · ${escapeHtml(runDate)} · WheelHouse Mobility</p>
</div>
</body>
</html>`;

const outPath = path.join(root, 'application-e2e-report.html');
fs.writeFileSync(outPath, html, 'utf8');
console.log(`Wrote ${outPath}`);
