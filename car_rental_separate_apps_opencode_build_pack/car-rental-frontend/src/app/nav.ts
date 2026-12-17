export interface NavItem {
  label: string;
  to?: string;
  icon: string;
  /** UI gating only — backend enforces every permission. */
  permission?: string | string[];
  /** UI-only plan gate; backend enforces the same feature key. */
  feature?: string;
  children?: NavItem[];
}

export const SUPERADMIN_NAV: NavItem[] = [
  { label: 'SuperAdmin Dashboard', to: '/superadmin/dashboard', icon: 'dashboard' },
  { label: 'Governance Console', to: '/superadmin/governance', icon: 'dashboard' },
  { label: 'Registered Admins & Tenants', to: '/superadmin/tenants', icon: 'settings' },
  { label: 'Subscription Roster', to: '/superadmin/subscriptions-roster', icon: 'finance' },
  { label: 'Payouts & Settlements', to: '/superadmin/payouts-settlements', icon: 'finance' },
  { label: 'Broadcast Offers & Alerts', to: '/superadmin/broadcast-offers', icon: 'bell' },
  { label: 'Notification Templates', to: '/superadmin/notification-templates', icon: 'bell' },
  { label: 'Notification Operations', to: '/superadmin/notification-ops', icon: 'bell' },
  { label: 'Messaging and push', to: '/superadmin/messaging', icon: 'bell' },
  { label: 'FX & Currency Desk', to: '/superadmin/fx', icon: 'finance' },
  { label: 'SaaS Plans & Feature Matrix', to: '/superadmin/plans', icon: 'finance' },
  { label: 'Unified Catalogue', to: '/superadmin/catalogue', icon: 'finance' },
  { label: 'Cost governance', to: '/superadmin/cost-governance', icon: 'finance' },
  { label: 'Enterprise SLA Contracts', to: '/superadmin/enterprise-contracts', icon: 'booking' },
  { label: 'Support Desk Tickets', to: '/superadmin/support-tickets', icon: 'reports' },
  { label: 'Support Knowledge Base', to: '/superadmin/knowledge-base', icon: 'reports' },
  { label: 'Team Roster', to: '/superadmin/team', icon: 'crm' },
  { label: 'Partner Commissions Hub', to: '/superadmin/commissions', icon: 'finance' },
  { label: 'DLT SMS & WhatsApp Templates', to: '/superadmin/dlt-templates', icon: 'bell' },
  { label: 'Platform Branding', to: '/superadmin/branding', icon: 'settings' },
  { label: 'Security Audit Logs', to: '/superadmin/audit-logs', icon: 'reports' },
  { label: 'System Health & Webhooks', to: '/superadmin/system-health', icon: 'dashboard' },
  { label: 'Profile', to: '/superadmin/dashboard', icon: 'dot' },
];

export const ADMIN_NAV: NavItem[] = [
  { label: 'Dashboard', to: '/admin/dashboard', icon: 'dashboard' },
  { label: 'Command Center', to: '/admin/command-center', icon: 'dashboard', permission: ['bookings.view', 'leads.view', 'vehicles.view'] },
  { label: 'Control Center', to: '/admin/control-center', icon: 'dashboard', permission: 'settings.manage' },
  { label: 'Owner Dashboard', to: '/admin/owner-dashboard', icon: 'reports', permission: 'reports.view' },
  {
    label: 'Approvals',
    to: '/admin/approvals',
    icon: 'reports',
    permission: ['settings.manage', 'inspection.manage', 'payments.refund', 'payments.manage', 'invoices.manage'],
  },
  {
    label: 'Saved on this device',
    to: '/admin/offline-queue',
    icon: 'reports',
    permission: ['inspection.manage', 'settings.manage'],
  },
  {
    label: 'CRM',
    icon: 'crm',
    permission: ['leads.view', 'customers.view'],
    children: [
      { label: 'Leads', to: '/admin/leads', icon: 'dot', permission: 'leads.view' },
      { label: 'Assign Leads', to: '/admin/leads/assign', icon: 'dot', permission: 'leads.assign' },
      { label: 'Pipeline', to: '/admin/leads/pipeline', icon: 'dot', permission: 'leads.view' },
      { label: 'Customers', to: '/admin/customers', icon: 'dot', permission: 'customers.view' },
      { label: 'Customer success', to: '/admin/customers/success', icon: 'dot', permission: 'customers.view' },
      { label: 'Review moderation', to: '/admin/reviews', icon: 'dot', permission: 'customers.view' },
      { label: 'Follow-ups', to: '/admin/followups', icon: 'dot', permission: 'leads.view' },
    ],
  },
  {
    label: 'Bookings',
    icon: 'booking',
    permission: ['bookings.view', 'driver.trips', 'driver.handover'],
    children: [
      { label: 'All bookings', to: '/admin/bookings', icon: 'dot', permission: 'bookings.view' },
      { label: 'Booking automation', to: '/admin/bookings/automation', icon: 'dot', permission: 'bookings.view' },
      { label: 'Staff route roster', to: '/admin/staff-routes', icon: 'dot', permission: 'bookings.view' },
      { label: 'Digital Rental Contracts', to: '/admin/contracts', icon: 'dot', permission: 'bookings.view' },
      { label: 'Handover & Inspection', to: '/admin/handover', icon: 'dot', permission: ['bookings.view', 'driver.handover'] },
      { label: 'AI Route & Shift Dispatcher', to: '/admin/ai-optimizer', icon: 'dot', permission: 'bookings.view', feature: 'dispatchDriverDuty' },
      { label: 'Contracts & Inspection', to: '/admin/contract-manager', icon: 'dot', permission: 'bookings.view' },
      { label: 'Quotes', to: '/admin/quotes', icon: 'dot', permission: 'quotes.view' },
      { label: 'Packages & plans', to: '/admin/packages', icon: 'dot', permission: 'quotes.view' },
      { label: 'Schedule', to: '/admin/calendar', icon: 'dot', permission: 'bookings.view' },
      { label: 'Availability', to: '/admin/availability', icon: 'dot', permission: 'bookings.view' },
      { label: 'Allocation Ledger', to: '/admin/allocations', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Dispatch', to: '/admin/dispatch', icon: 'dot', permission: 'bookings.view', feature: 'dispatchDriverDuty' },
      { label: 'Relay dispatch', to: '/admin/relay', icon: 'dot', permission: 'bookings.view' },
    ],
  },
  {
    label: 'Fleet',
    icon: 'fleet',
    permission: ['vehicles.view', 'drivers.view'],
    children: [
      { label: 'Drivers', to: '/admin/drivers', icon: 'dot', permission: 'drivers.view' },
      { label: 'Vehicles', to: '/admin/vehicles', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Asset classes', to: '/admin/asset-classes', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Vehicle categories', to: '/admin/categories', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Rate cards', to: '/admin/rate-cards', icon: 'dot', permission: 'quotes.view' },
      { label: 'Project sites', to: '/admin/project-sites', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Fleet operations', to: '/admin/fleet-ops', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Trackers & alerts', to: '/admin/telematics', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Paperwork & safety', to: '/admin/compliance', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Vehicle features', to: '/admin/features', icon: 'dot', permission: 'vehicles.view' },
      { label: 'Fleet papers', to: '/admin/documents', icon: 'dot', permission: 'vehicle.documents' },
    ],
  },
  {
    label: 'Subscriptions (CaaS)',
    icon: 'finance',
    permission: 'payments.view',
    children: [
      { label: 'Overview & Roster', to: '/admin/subscriptions', icon: 'dot', permission: 'payments.view' },
      { label: 'Subscription Plans', to: '/admin/subscriptions/plans', icon: 'dot', permission: 'payments.view' },
      { label: 'Assign Subscription', to: '/admin/subscriptions/assign', icon: 'dot', permission: 'payments.view' },
      { label: 'Verify QR & Handover', to: '/admin/subscriptions/verify', icon: 'dot', permission: 'payments.view' },
    ],
  },
  {
    label: 'Finance',
    icon: 'finance',
    permission: 'payments.view',
    children: [
      { label: 'Finance Hub', to: '/admin/finance', icon: 'dot', permission: 'payments.view' },
      { label: 'Vendor Payouts Ledger', to: '/admin/vendor-payouts', icon: 'dot', permission: 'payments.view' },
      { label: 'Revenue Collections', to: '/admin/finance/revenue', icon: 'dot', permission: 'payments.view' },
      { label: 'Driver & Staff Payroll', to: '/admin/finance/payroll', icon: 'dot', permission: 'payments.view' },
      { label: 'Operational Expenses', to: '/admin/finance/expenses', icon: 'dot', permission: 'payments.view' },
      { label: 'Accounting export', to: '/admin/accounting-export', icon: 'dot', permission: 'reports.export' },
      { label: 'Payment Reminders Engine', to: '/admin/finance/reminders', icon: 'dot', permission: 'payments.view' },
      { label: 'Payments Ledger', to: '/admin/payments', icon: 'dot', permission: 'payments.view' },
      { label: 'Payment matching', to: '/admin/reconciliation', icon: 'dot', permission: 'payments.view' },
      { label: 'GST & E-Invoice', to: '/admin/gst', icon: 'dot', permission: 'invoices.view' },
      { label: 'Invoices', to: '/admin/invoices', icon: 'dot', permission: 'invoices.view' },
      { label: 'Corporate Monthly Billing', to: '/admin/corporate-billing', icon: 'dot', permission: 'invoices.view' },
      { label: 'Discounts', to: '/admin/discounts', icon: 'dot', permission: 'discounts.manage' },
      { label: 'Offers', to: '/admin/offers', icon: 'dot', permission: 'offers.manage' },
    ],
  },
  {
    label: 'Marketing',
    icon: 'marketing',
    permission: ['rewards.view', 'referrals.view', 'offers.manage'],
    children: [
      { label: 'Promotions & Campaigns', to: '/admin/promotions', icon: 'dot', permission: 'offers.manage', feature: 'whatsappSms' },
      { label: 'Rewards', to: '/admin/rewards', icon: 'dot', permission: 'rewards.view', feature: 'rewards' },
      { label: 'Referrals', to: '/admin/referrals', icon: 'dot', permission: 'referrals.view', feature: 'referrals' },
    ],
  },
  {
    label: 'Website',
    icon: 'marketing',
    permission: 'content.manage',
    children: [
      { label: 'Blog posts', to: '/admin/website/blog', icon: 'dot', permission: 'content.manage' },
      { label: 'Pricing plans', to: '/admin/website/pricing', icon: 'dot', permission: 'content.manage' },
      { label: 'CaaS plans', to: '/admin/website/caas', icon: 'dot', permission: 'content.manage' },
      { label: 'Newsletter', to: '/admin/website/newsletter', icon: 'dot', permission: 'content.manage' },
    ],
  },
  { label: 'Support & Help Desk', to: '/admin/tenant-support', icon: 'reports', permission: 'settings.manage' },
  { label: 'Platform Offers & Upgrades', to: '/admin/platform-offers', icon: 'bell', permission: 'settings.manage' },
  { label: 'Pilot UAT Sign-off', to: '/admin/pilot-uat', icon: 'reports' },
  { label: 'Reports', to: '/admin/reports', icon: 'reports', permission: 'reports.view' },
  { label: 'Asset & Operator 360', to: '/admin/reports/360', icon: 'reports', permission: 'reports.view' },
  { label: 'Export Database', to: '/admin/data-export', icon: 'finance', permission: 'settings.manage' },
  { label: 'SaaS Billing & Plan', to: '/admin/saas-billing', icon: 'finance', permission: 'settings.manage' },
  {
    label: 'Settings',
    icon: 'settings',
    permission: 'settings.manage',
    children: [
      { label: 'Subscription and billing', to: '/admin/saas-billing', icon: 'dot', permission: 'settings.manage' },
      { label: 'Tax invoices', to: '/admin/saas-invoices', icon: 'dot', permission: 'settings.manage' },
      { label: 'Export Database Backup', to: '/admin/data-export', icon: 'dot', permission: 'settings.manage' },
      { label: 'Account & billing', to: '/admin/account', icon: 'dot', permission: 'settings.manage' },
      { label: 'Plan and usage', to: '/admin/entitlements', icon: 'dot', permission: 'settings.manage' },
      { label: 'Apps and connections', to: '/admin/integrations', icon: 'dot', permission: 'settings.manage', feature: 'apiWebhooks' },
      { label: 'History of changes', to: '/admin/audit-logs', icon: 'dot', permission: 'settings.manage' },
      { label: 'Notification templates', to: '/admin/notification-templates', icon: 'bell', permission: 'settings.manage' },
  { label: 'Messaging and delivery', to: '/admin/messaging', icon: 'bell', permission: 'settings.manage' },
  { label: 'Meta lead ads', to: '/admin/meta', icon: 'crm', permission: 'settings.manage' },
      { label: 'Notification operations', to: '/admin/notification-ops', icon: 'bell', permission: 'notifications.manage' },
      { label: 'Services & pricing', to: '/admin/settings/services', icon: 'dot', permission: 'settings.manage' },
      { label: 'Company', to: '/admin/settings', icon: 'dot', permission: 'settings.manage' },
      { label: 'Branches', to: '/admin/branches', icon: 'dot', permission: 'settings.manage', feature: 'multiBranch' },
      { label: 'Feature flags', to: '/admin/feature-flags', icon: 'dot', permission: 'settings.manage' },
      { label: 'Connected app updates', to: '/admin/outbox', icon: 'dot', permission: 'settings.manage' },
      { label: 'Privacy & data requests', to: '/admin/privacy', icon: 'dot', permission: 'settings.manage' },
      { label: 'Team and access', to: '/admin/team', icon: 'dot', permission: 'users.view' },
      { label: 'Roles', to: '/admin/roles', icon: 'dot', permission: 'roles.view' },
    ],
  },
  { label: 'Notifications', to: '/admin/notifications', icon: 'bell', permission: 'notifications.view' },
  { label: 'Profile', to: '/admin/profile', icon: 'dot' },
];

export const BILLING_NAV: NavItem[] = [
  { label: 'Billing Operations', to: '/superadmin/billing-operations', icon: 'dashboard' },
  { label: 'Payouts & Settlements', to: '/superadmin/payouts-settlements', icon: 'finance' },
  { label: 'Partner Commissions Hub', to: '/superadmin/commissions', icon: 'finance' },
  { label: 'Subscription Roster', to: '/superadmin/subscriptions-roster', icon: 'finance' },
  { label: 'Profile', to: '/superadmin/payouts-settlements', icon: 'dot' },
];

export const PARTNER_NAV: NavItem[] = [
  { label: 'Partner Dashboard', to: '/partner/dashboard', icon: 'dashboard' },
  { label: 'Referral Links & Promos', to: '/partner/referrals', icon: 'crm' },
  { label: 'Referred Tenants', to: '/partner/tenants', icon: 'settings' },
  { label: 'Commission Payouts', to: '/partner/payouts', icon: 'finance' },
  { label: 'Statement & Compliance', to: '/partner/statement', icon: 'finance' },
  { label: 'Partner Analytics', to: '/partner/analytics', icon: 'reports' },
  { label: 'Profile', to: '/partner/statement', icon: 'dot' },
];

export const SUPPORT_NAV: NavItem[] = [
  { label: 'Support Workspace Queue', to: '/support/workspace', icon: 'reports' },
  { label: 'System Diagnostics & Impersonation', to: '/support/diagnostics', icon: 'settings' },
  { label: 'Support SLA Analytics', to: '/support/analytics', icon: 'dashboard' },
  { label: 'Profile', to: '/support/workspace', icon: 'dot' },
];

export const DRIVER_NAV: NavItem[] = [
  { label: 'Duty Console', to: '/driver/duty', icon: 'fleet' },
  { label: 'My Bookings', to: '/driver/bookings', icon: 'booking' },
  { label: 'Live Dispatch Queue', to: '/driver/dispatch', icon: 'dashboard' },
  { label: 'Duty & Fleet Roster', to: '/driver/availability', icon: 'booking' },
  { label: 'Trip History Logbook', to: '/driver/trips', icon: 'crm' },
  { label: 'Batta & Payroll Ledger', to: '/driver/payroll', icon: 'finance' },
  { label: 'Driver Dossier & License', to: '/driver/profile', icon: 'dot' },
  { label: 'Duty Alerts', to: '/driver/notifications', icon: 'bell' },
];

export const SALES_NAV: NavItem[] = [
  { label: 'Sales Dashboard', to: '/sales/dashboard', icon: 'dashboard' },
  { label: 'My Leads', to: '/sales/leads', icon: 'crm' },
  { label: 'Lead Pipeline', to: '/sales/pipeline', icon: 'dot' },
  { label: 'My Bookings', to: '/sales/bookings', icon: 'booking' },
  { label: 'Quotations', to: '/sales/quotes', icon: 'finance', permission: 'quotes.view' },
  { label: 'Follow-ups Desk', to: '/sales/followups', icon: 'bell' },
  { label: 'Customers', to: '/sales/customers', icon: 'crm', permission: 'customers.view' },
  { label: 'Rental Packages', to: '/sales/packages', icon: 'finance' },
  { label: 'Fleet Vehicles', to: '/sales/vehicles', icon: 'fleet' },
  { label: 'Chauffeur Directory', to: '/sales/drivers', icon: 'crm' },
  { label: 'Fleet Availability', to: '/sales/availability', icon: 'booking' },
  { label: 'Live Dispatch', to: '/sales/dispatch', icon: 'fleet' },
  { label: 'Profile', to: '/sales/profile', icon: 'dot' },
];

