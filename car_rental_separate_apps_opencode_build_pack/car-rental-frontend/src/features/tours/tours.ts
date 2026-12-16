export type TourStep = {
  /** CSS selector for the element to spotlight; omitted = centred story card. */
  target?: string;
  title: string;
  body: string;
};

export type TourDefinition = {
  id: string;
  title: string;
  subtitle: string;
  match: (pathname: string) => boolean;
  steps: TourStep[];
};

const SIDEBAR = 'aside[aria-label="Sidebar navigation"]';
const HEADER = 'header';
const PAGE_TITLE = 'main h1';
const MAIN = 'main';

function startsWithAny(pathname: string, paths: string[]): boolean {
  return paths.some((path) => pathname === path || pathname.startsWith(`${path}/`));
}

export const TOURS: TourDefinition[] = [
  {
    id: 'dashboard',
    title: 'Your command centre',
    subtitle: 'A quick story of how your day flows',
    match: (pathname) => pathname === '/admin/dashboard',
    steps: [
      {
        title: 'Welcome to your operations overview',
        body: 'This is the live pulse of your rental business — bookings, revenue, fleet readiness and pending work, all in one place.',
      },
      {
        target: PAGE_TITLE,
        title: 'Start with today at a glance',
        body: 'The headline shows your active hub. Switch hubs from the header whenever you want to look at another branch.',
      },
      {
        target: MAIN,
        title: 'Numbers that actually matter',
        body: 'Track bookings, collections, active rides and free vehicles here. Scroll down for contract expiry radar, vehicle-level profit and booking trends.',
      },
      {
        target: SIDEBAR,
        title: 'Everything else lives in the sidebar',
        body: 'Bookings, fleet, customers, finance and settings are grouped into clear sections. Complex pages will offer their own short tour the first time you open them.',
      },
      {
        target: HEADER,
        title: 'Stay in control from the header',
        body: 'Use the branch selector, language and currency switchers, notifications and the Help (?) menu. You can replay any tour from Help at any time.',
      },
    ],
  },
  {
    id: 'booking-create',
    title: 'Creating a booking',
    subtitle: 'From enquiry to confirmed trip',
    match: (pathname) => pathname === '/admin/bookings/new',
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Build a booking step by step',
        body: 'The wizard walks you through customer, trip, vehicle and payment details. Required fields are marked so you never miss anything.',
      },
      {
        target: MAIN,
        title: 'Price is calculated for you',
        body: 'Choose a package or rate card and the engine works out base fare, extra KM, extra hours, driver charges and taxes automatically.',
      },
      {
        target: SIDEBAR,
        title: 'Where to find it again',
        body: 'Saved bookings appear under All bookings. Quotes and follow-ups live beside it in the Bookings section.',
      },
    ],
  },
  {
    id: 'bookings',
    title: 'Bookings & quotes',
    subtitle: 'Your reservations pipeline',
    match: (pathname) => pathname === '/admin/bookings' || (pathname.startsWith('/admin/bookings/') && pathname !== '/admin/bookings/new'),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Every reservation in one ledger',
        body: 'Search by booking number, customer or vehicle, filter by status and open any trip to see its full timeline.',
      },
      {
        target: MAIN,
        title: 'Follow a trip through its lifecycle',
        body: 'From pending to confirmed, driver assigned, handover, on-trip and completed — each step is tracked with a complete audit trail.',
      },
      {
        target: 'a[href="/admin/bookings/new"]',
        title: 'Create the next booking',
        body: 'Start a new booking here when a customer calls or walks in. The wizard handles pricing, availability and documents.',
      },
      {
        target: 'a[href="/admin/quotes"]',
        title: 'Send a quote first',
        body: 'Not ready to confirm? Create a quote, share it with the customer and convert it into a booking once they accept.',
      },
    ],
  },
  {
    id: 'dispatch',
    title: 'Dispatch & relay',
    subtitle: 'Keeping trips moving',
    match: (pathname) => startsWithAny(pathname, ['/admin/dispatch', '/admin/relay']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Assign vehicles and drivers with confidence',
        body: 'The dispatch board shows what is ready to go, who is free and what needs attention before the next pickup.',
      },
      {
        target: MAIN,
        title: 'Live trip execution',
        body: 'Assign drivers, monitor trip status and handle relay legs. Conflict checks help you avoid double-booking a vehicle or driver.',
      },
      {
        target: 'a[href="/admin/relay"]',
        title: 'Long routes can be split into legs',
        body: 'Relay dispatch lets you hand over between drivers or vehicles while keeping one customer booking intact.',
      },
      {
        target: SIDEBAR,
        title: 'Driver duty syncs here',
        body: 'Drivers see assigned trips in their duty console. Availability and duty status flow back to this board in real time.',
      },
    ],
  },
  {
    id: 'handover',
    title: 'Handover & inspection',
    subtitle: 'Clean paperwork, happy customers',
    match: (pathname) => startsWithAny(pathname, ['/admin/handover', '/admin/contract-manager', '/admin/contracts']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'A safe, documented handover',
        body: 'Before keys change hands, record vehicle condition, fuel, odometer and customer documents — all in one flow.',
      },
      {
        target: MAIN,
        title: 'Digital condition reports',
        body: 'Photos and checklist items protect both you and the customer. Damage claims and deposits stay linked to the booking.',
      },
      {
        target: 'a[href="/admin/contracts"]',
        title: 'Agreements live alongside',
        body: 'Rental agreements can be signed digitally and archived with the booking for future reference.',
      },
    ],
  },
  {
    id: 'vehicles',
    title: 'Vehicles & fleet',
    subtitle: 'Your assets, ready to earn',
    match: (pathname) => startsWithAny(pathname, ['/admin/vehicles', '/admin/fleet']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Every vehicle in your fleet',
        body: 'See availability, status, pricing and documents for each vehicle. Click any row to edit specs, photos or financial details.',
      },
      {
        target: MAIN,
        title: 'Keep status accurate',
        body: 'Available, on trip, maintenance or inactive — accurate status keeps availability and dispatch reliable.',
      },
      {
        target: 'a[href="/admin/documents"]',
        title: 'Documents and renewals',
        body: 'Track RC, insurance, PUC and fitness expiry so no vehicle goes on the road with lapsed paperwork.',
      },
      {
        target: 'a[href="/admin/packages"]',
        title: 'Connect vehicles to price plans',
        body: 'Rental packages decide what customers pay. Add or edit plans whenever your rates change.',
      },
    ],
  },
  {
    id: 'documents',
    title: 'Paperwork & compliance',
    subtitle: 'Never miss a renewal',
    match: (pathname) => startsWithAny(pathname, ['/admin/documents', '/admin/compliance']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Compliance without spreadsheets',
        body: 'All vehicle and driver documents are tracked with expiry dates and renewal status.',
      },
      {
        target: MAIN,
        title: 'See what is expiring soon',
        body: 'Filter by status or expiry window, upload fresh documents and keep verification notes together.',
      },
      {
        target: 'a[href="/admin/compliance"]',
        title: 'Renewal tasks and audit trail',
        body: 'The compliance centre highlights overdue items and keeps a history of renewals and checks.',
      },
    ],
  },
  {
    id: 'packages',
    title: 'Packages & rate cards',
    subtitle: 'How your pricing works',
    match: (pathname) => startsWithAny(pathname, ['/admin/packages', '/admin/rate-cards']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Plans customers can book',
        body: 'Packages combine included hours, included kilometres, base price, extra KM/hour rates and driver charges.',
      },
      {
        target: MAIN,
        title: 'Simple, transparent pricing',
        body: 'Edit a plan or add a new one for a vehicle category or trip type. The booking wizard picks these up immediately.',
      },
      {
        target: 'a[href="/admin/rate-cards"]',
        title: 'Need route-based pricing?',
        body: 'Rate cards handle point-to-point and specialised routes on top of standard packages.',
      },
    ],
  },
  {
    id: 'payments',
    title: 'Payments & invoices',
    subtitle: 'Following the money',
    match: (pathname) => startsWithAny(pathname, ['/admin/payments', '/admin/payments-ledger', '/admin/invoices', '/admin/reconciliation', '/admin/finance']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Collections and receivables',
        body: 'Record payments, track dues, download invoices and reconcile settlements from this finance area.',
      },
      {
        target: MAIN,
        title: 'One source of financial truth',
        body: 'Deposits, refunds, GST invoices and payment reminders all stay linked to the underlying booking.',
      },
      {
        target: 'a[href="/admin/invoices"]',
        title: 'GST invoices',
        body: 'Raise and download tax invoices, and check e-invoice or e-way bill details when enabled on your plan.',
      },
      {
        target: 'a[href="/admin/saas-billing"]',
        title: 'Your own subscription lives separately',
        body: 'This is customer money. Your platform plan and usage are under SaaS Billing & Plan in Settings.',
      },
    ],
  },
  {
    id: 'leads',
    title: 'Leads & pipeline',
    subtitle: 'Winning more customers',
    match: (pathname) => startsWithAny(pathname, ['/admin/leads', '/admin/customers']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Every enquiry in one place',
        body: 'Capture leads from calls, walk-ins and campaigns, then move them through your pipeline.',
      },
      {
        target: MAIN,
        title: 'Assign, follow up and convert',
        body: 'Distribute leads across the team, schedule follow-ups and convert qualified leads into quotes or bookings.',
      },
      {
        target: 'a[href="/admin/leads/pipeline"]',
        title: 'Visual pipeline board',
        body: 'Drag deals across stages to see what needs attention next. Each column shows its value at a glance.',
      },
      {
        target: 'a[href="/admin/customers"]',
        title: 'Customer history',
        body: 'Once a lead converts, their profile keeps every booking, payment and document in one timeline.',
      },
    ],
  },
  {
    id: 'marketing',
    title: 'Offers & messaging',
    subtitle: 'Bringing customers back',
    match: (pathname) => startsWithAny(pathname, ['/admin/offers', '/admin/promotions', '/admin/messaging', '/admin/discounts']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Offers that convert',
        body: 'Create promotional offers, discounts and campaigns for your customers. Pause or activate them anytime.',
      },
      {
        target: MAIN,
        title: 'Reach customers where they are',
        body: 'Use messaging settings for WhatsApp, SMS and email updates on bookings, reminders and offers.',
      },
      {
        target: 'a[href="/admin/messaging"]',
        title: 'Message templates & delivery',
        body: 'Configure channels and templates so customers receive timely, branded communication.',
      },
    ],
  },
  {
    id: 'team',
    title: 'Team & roles',
    subtitle: 'Right access for every person',
    match: (pathname) => startsWithAny(pathname, ['/admin/team', '/admin/roles']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Your people and their access',
        body: 'Invite staff, assign branches and choose exactly what each person can see and do.',
      },
      {
        target: MAIN,
        title: 'Roles keep things safe',
        body: 'Use built-in roles like Branch Manager, Dispatcher or Accountant, or tailor permissions for custom roles.',
      },
      {
        target: 'a[href="/admin/roles"]',
        title: 'Fine-tune permissions',
        body: 'Each role is a set of permissions. Changes take effect the next time the user signs in or refreshes.',
      },
    ],
  },
  {
    id: 'billing',
    title: 'SaaS billing & plan usage',
    subtitle: 'Your platform subscription',
    match: (pathname) => startsWithAny(pathname, ['/admin/saas-billing', '/admin/entitlements', '/admin/saas-invoices']),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Your plan, invoices and usage',
        body: 'See your current plan, what is included, how much you have used and your billing history.',
      },
      {
        target: MAIN,
        title: 'Upgrade or change a plan',
        body: 'Compare plans, apply a promo code and pay securely. Plan changes are prorated so you only pay the difference.',
      },
      {
        target: 'a[href="/admin/entitlements"]',
        title: 'Understand your limits',
        body: 'The Plan & usage page shows every feature and limit with live consumption, so there are no surprises.',
      },
    ],
  },
  {
    id: 'tenant-360',
    title: 'Tenant 360',
    subtitle: 'Support a workspace with confidence',
    match: (pathname) => /^\/superadmin\/tenants\/[^/]+\/360\/?$/.test(pathname),
    steps: [
      {
        target: PAGE_TITLE,
        title: 'The complete tenant story',
        body: 'Usage counts, plan, memberships, tickets, payments and recent audit activity for this workspace.',
      },
      {
        target: MAIN,
        title: 'Plan & entitlements editor',
        body: 'Inherit plan defaults or force individual features and limits for this tenant only. Changes apply live and are audited.',
      },
    ],
  },
  {
    id: 'superadmin-tenants',
    title: 'Tenants & subscriptions',
    subtitle: 'Managing every workspace',
    match: (pathname) => pathname === '/superadmin/tenants',
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Every tenant at a glance',
        body: 'Search businesses, check trial and subscription status, open Tenant 360 or adjust access and trial limits.',
      },
      {
        target: MAIN,
        title: 'Create and support tenants',
        body: 'Create a new workspace, activate or suspend it, extend a trial or impersonate the owner for support.',
      },
      {
        target: 'a[href="/superadmin/plans"]',
        title: 'Plans and feature matrix',
        body: 'Plans, limits and the feature matrix are managed centrally under SaaS Plans & Feature Matrix.',
      },
    ],
  },
  {
    id: 'superadmin-plans',
    title: 'SaaS plans & feature matrix',
    subtitle: 'One place to shape every plan',
    match: (pathname) => pathname === '/superadmin/plans',
    steps: [
      {
        target: PAGE_TITLE,
        title: 'Commercial plans and promotions',
        body: 'Create plans, set prices and limits, manage promo codes and targeted discounts.',
      },
      {
        target: MAIN,
        title: 'The feature matrix',
        body: 'Toggle features per tier from the Matrix tab. Tenant Plan & usage and Tenant 360 read the same catalogue automatically.',
      },
      {
        target: 'a[href="/superadmin/tenants"]',
        title: 'Apply plan changes to tenants',
        body: 'Per-tenant overrides live in Tenant 360 → Plan & entitlements, so you can tailor access without changing the base plan.',
      },
    ],
  },
];

export function getTourForPath(pathname: string): TourDefinition | null {
  return TOURS.find((tour) => tour.match(pathname)) || null;
}

export function getTourById(tourId: string): TourDefinition | null {
  return TOURS.find((tour) => tour.id === tourId) || null;
}
