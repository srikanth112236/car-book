export interface PermissionGroup {
  label: string;
  description?: string;
  icon?: string;
  permissions: string[];
}

export const PERMISSION_LABELS: Record<string, { title: string; desc: string }> = {
  'leads.view': { title: 'View Leads & Pipeline', desc: 'Browse CRM leads, pipeline stages, and follow-ups' },
  'leads.create': { title: 'Create Leads', desc: 'Add new prospective rental leads' },
  'leads.edit': { title: 'Edit Leads', desc: 'Update lead details, requirements, and status' },
  'leads.assign': { title: 'Assign Leads', desc: 'Assign leads to sales representatives and managers' },

  'customers.view': { title: 'View Customers', desc: 'Access customer profiles, history, and verification' },
  'customers.create': { title: 'Create Customers', desc: 'Add new customer records to directory' },
  'customers.edit': { title: 'Edit Customers', desc: 'Update customer profiles, documents, and VIP notes' },

  'bookings.view': { title: 'View Bookings', desc: 'Access rental bookings, schedule, and contracts' },
  'bookings.create': { title: 'Create Bookings', desc: 'Create new vehicle rental reservations' },
  'bookings.edit': { title: 'Edit Bookings', desc: 'Modify reservation dates, vehicles, and terms' },
  'bookings.cancel': { title: 'Cancel Bookings', desc: 'Cancel active or upcoming reservations' },
  'bookings.confirm': { title: 'Confirm Bookings', desc: 'Approve and confirm booking requests' },

  'quotes.view': { title: 'View Price Quotes', desc: 'Access instant rental quotes and packages' },
  'quotes.create': { title: 'Create Price Quotes', desc: 'Generate custom price estimates for clients' },

  'vehicles.view': { title: 'View Fleet Vehicles', desc: 'See vehicle inventory, status, and telemetry' },
  'vehicles.manage': { title: 'Manage Fleet Vehicles', desc: 'Add/edit fleet cars, maintenance, and documents' },
  'drivers.view': { title: 'View Drivers', desc: 'Access driver duty roster, documents, and trips' },
  'drivers.manage': { title: 'Manage Drivers', desc: 'Add/edit drivers, licenses, and payroll details' },
  'drivers.assign': { title: 'Assign Drivers', desc: 'Assign chauffeurs and drivers to dispatch trips' },
  'rides.view': { title: 'View Chauffeur Trips', desc: 'Monitor active trips and route tracking' },
  'rides.manage': { title: 'Manage Chauffeur Trips', desc: 'Start, pause, or complete active trip duties' },

  'payments.view': { title: 'View Payments Ledger', desc: 'Access revenue, payments, and financial ledgers' },
  'payments.refund': { title: 'Issue Refunds', desc: 'Process security deposit & booking refunds' },
  'invoices.view': { title: 'View Invoices', desc: 'Access tax invoices and payment receipts' },
  'invoices.create': { title: 'Create Invoices', desc: 'Generate custom billing invoices' },
  'discounts.manage': { title: 'Manage Discounts', desc: 'Configure promotional promo codes & discounts' },
  'offers.manage': { title: 'Manage Offers', desc: 'Create marketing special package offers' },

  'rewards.view': { title: 'View Rewards Program', desc: 'Access customer loyalty points & rewards' },
  'rewards.manage': { title: 'Manage Rewards Program', desc: 'Configure point redemption rules & tiers' },
  'referrals.view': { title: 'View Referral Engine', desc: 'Monitor referral links and affiliate payouts' },
  'referrals.manage': { title: 'Manage Referral Engine', desc: 'Set referral commission percentages & rewards' },

  'notifications.view': { title: 'View Notifications', desc: 'Access system alerts, SMS, and WhatsApp logs' },
  'notifications.manage': { title: 'Send Notifications', desc: 'Broadcast custom SMS and email notifications' },
  'reports.view': { title: 'View Reports & Analytics', desc: 'Access revenue, occupancy, and fleet reports' },
  'reports.export': { title: 'Export Reports (CSV/PDF)', desc: 'Download detailed data exports' },

  'settings.manage': { title: 'Company & Branch Settings', desc: 'Configure company branding, policies, and hubs' },
  'features.manage': { title: 'Manage Feature Flags', desc: 'Toggle platform features and module access' },
  'users.view': { title: 'View Staff & Team', desc: 'Access staff directory and assigned roles' },
  'users.manage': { title: 'Manage Staff Accounts', desc: 'Add/edit staff accounts and branch assignments' },
  'roles.view': { title: 'View Access Roles', desc: 'Browse role matrix and permission bundles' },
  'roles.manage': { title: 'Manage Access Roles', desc: 'Create, edit, or delete permission roles' },
  'ai.use': { title: 'Use AI Route Optimizer', desc: 'Access AI dispatch and shift optimization tools' },
};

/** Domain-grouped matrix sections — keeps PermissionMatrix under the size cap. */
export const PERMISSION_GROUPS: PermissionGroup[] = [
  { label: 'Leads & CRM', icon: '🎯', description: 'Leads, sales pipeline, and follow-up management', permissions: ['leads.view', 'leads.create', 'leads.edit', 'leads.assign'] },
  { label: 'Customers', icon: '👥', description: 'Customer directory, verification, and profiles', permissions: ['customers.view', 'customers.create', 'customers.edit'] },
  {
    label: 'Bookings & Contracts',
    icon: '🚗',
    description: 'Reservations, digital contracts, and handovers',
    permissions: ['bookings.view', 'bookings.create', 'bookings.edit', 'bookings.cancel', 'bookings.confirm'],
  },
  { label: 'Quotes & Packages', icon: '📑', description: 'Price estimates and rental packages', permissions: ['quotes.view', 'quotes.create'] },
  {
    label: 'Fleet & Drivers',
    icon: '🚘',
    description: 'Vehicles, maintenance, drivers, and trip dispatch',
    permissions: ['vehicles.view', 'vehicles.manage', 'drivers.view', 'drivers.manage', 'drivers.assign', 'rides.view', 'rides.manage'],
  },
  {
    label: 'Finance & Invoices',
    icon: '💰',
    description: 'Payments, tax invoices, refunds, and promo codes',
    permissions: ['payments.view', 'payments.refund', 'invoices.view', 'invoices.create', 'discounts.manage', 'offers.manage'],
  },
  {
    label: 'Rewards & Referrals',
    icon: '🎁',
    description: 'Loyalty points and referral commission engine',
    permissions: ['rewards.view', 'rewards.manage', 'referrals.view', 'referrals.manage'],
  },
  { label: 'Notifications & Reports', icon: '📊', description: 'System alerts, SMS, and analytics reports', permissions: ['notifications.view', 'notifications.manage', 'reports.view', 'reports.export'] },
  {
    label: 'Administration & System',
    icon: '⚙️',
    description: 'Settings, staff accounts, roles, and AI tools',
    permissions: ['settings.manage', 'features.manage', 'users.view', 'users.manage', 'roles.view', 'roles.manage', 'ai.use'],
  },
];
