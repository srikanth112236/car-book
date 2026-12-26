/**
 * Target route matrix � single source of truth for route permissions and roles.
 * Governs app/router.tsx and app/nav.ts.
 */

export const ROUTE_PERMISSIONS = {
  // Operational Staff / Tenant Admin Base
  dashboard: [
    'bookings.view',
    'leads.view',
    'customers.view',
    'vehicles.view',
    'drivers.view',
    'payments.view',
    'reports.view',
    'settings.manage',
  ],
  commandCenter: 'bookings.view',
  profile: [
    'bookings.view',
    'leads.view',
    'customers.view',
    'vehicles.view',
    'drivers.view',
    'payments.view',
    'reports.view',
    'settings.manage',
  ],

  // CRM
  leads: 'leads.view',
  leadCreate: 'leads.create',
  leadPipeline: 'leads.view',
  customers: 'customers.view',
  customerCreate: 'customers.create',
  followups: 'leads.view',

  // Bookings & Dispatch
  bookings: 'bookings.view',
  bookingCreate: 'bookings.create',
  contracts: 'bookings.view',
  handover: 'bookings.view',
  aiOptimizer: 'bookings.view',
  contractManager: 'bookings.view',
  quotes: 'quotes.view',
  packages: 'quotes.view',
  calendar: 'bookings.view',
  availability: 'bookings.view',
  staffRoutes: 'bookings.view',
  dispatch: 'bookings.view',
  relay: 'bookings.view',
  deliveryOpsLive: 'settings.manage',
  ridesOpsLive: 'rides.ops.manage',
  ridesSettlements: 'rides.settlements.manage',
  ridesLaunch: 'rides.settlements.manage',
  ridesZones: 'rides.zones.manage',
  ridesRateCards: 'rides.ratecards.manage',
  ridesPassConfig: 'rides.settlements.manage',
  ridesSupport: 'rides.support.manage',
  ridesEngagement: 'notifications.manage',
  deliveryObservability: 'settings.manage',
  riderDirectory: 'settings.manage',
  riderPlans: 'settings.manage',
  riderPayouts: 'settings.manage',
  rewardPrograms: 'rewards.view',
  rewardProgramGrants: 'rewards.view',

  // Fleet & Drivers
  fleet: 'vehicles.view',
  vehicles: 'vehicles.view',
  categories: 'vehicles.view',
  features: 'vehicles.view',
  documents: 'vehicle.documents',
  drivers: 'drivers.view',
  driverConsole: 'drivers.view',

  // Subscriptions & Finance
  subscriptions: 'payments.view',
  finance: 'payments.view',
  payments: 'payments.view',
  invoices: 'invoices.view',
  corporateBilling: 'invoices.view',
  discounts: 'discounts.manage',
  offers: 'offers.manage',
  vendorPayouts: 'payments.view',
  saasInvoices: 'settings.manage',
  saasBilling: 'settings.manage',

  // Marketing & Loyalty
  rewards: 'rewards.view',
  referrals: 'referrals.view',

  // Reports
  reports: 'reports.view',

  // Marketplace
  vendorDashboard: 'marketplace.listings.view',
  vendorListings: 'marketplace.listings.view',
  vendorBookings: 'bookings.view',
  vendorSettlement: 'marketplace.settlements.view',
  vendorDisputes: 'marketplace.disputes.view',
  vendorReviews: 'marketplace.disputes.view',
  vendorProfile: 'marketplace.listings.view',
  marketplaceSellers: 'marketplace.sellers.manage',
  marketplaceListings: 'marketplace.listings.view',
  tenantMarketplace: 'marketplace.sellers.manage',
  marketplaceTrust: 'marketplace.disputes.view',

  // Settings & RBAC
  companySettings: 'settings.manage',
  branches: 'settings.manage',
  featureFlags: 'settings.manage',
  team: 'users.view',
  roles: 'roles.view',
  tenantSupport: 'settings.manage',
  platformOffers: 'settings.manage',
  notifications: 'notifications.view',
  notificationTemplates: 'settings.manage',
  notificationOps: 'notifications.manage',
} as const;

export type RoutePermissionKey = keyof typeof ROUTE_PERMISSIONS;
