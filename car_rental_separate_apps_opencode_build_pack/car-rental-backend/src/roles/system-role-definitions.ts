import { ALL_PERMISSIONS } from './dto/role.dto';

export interface SystemRoleDefinition {
  name: string;
  description: string;
  permissions: string[];
}

const DRIVER_PERMISSIONS = [
  'bookings.view',
  'bookings.edit',
  'vehicles.view',
  'drivers.view',
  'rides.view',
  'rides.manage',
  'driver.duty',
  'driver.trips',
  'driver.handover',
  'inspection.verify',
  'notifications.view',
  'branches.view',
];

const CUSTOMER_PERMISSIONS = ['customer.portal'];

const VENDOR_ADMIN_PERMISSIONS = [
  'bookings.view', 'bookings.edit',
  'vehicles.view',
  'customers.view',
  'marketplace.listings.view', 'marketplace.listings.manage',
  'marketplace.settlements.view',
  'marketplace.disputes.view', 'marketplace.disputes.manage',
  'marketplace.pools.view', 'marketplace.pools.manage', 'marketplace.oneway.manage',
  'inspection.view',
  'reports.view',
  'notifications.view', 'branches.view',
];

/**
 * Vendor Staff mirrors the VENDOR_STAFF capability row: they can create/edit
 * their workspace listings and one-way rides and fulfil bookings, but cannot
 * cancel confirmed bookings, see settlements or manage disputes.
 */
const VENDOR_STAFF_PERMISSIONS = [
  'bookings.view', 'bookings.edit',
  'vehicles.view',
  'marketplace.listings.view', 'marketplace.listings.manage',
  'marketplace.oneway.manage',
  'inspection.view', 'inspection.manage',
  'notifications.view', 'branches.view',
];

const BRANCH_MANAGER_PERMISSIONS = [
  'vehicles.view',
  'vehicles.manage',
  'bookings.view',
  'bookings.create',
  'bookings.edit',
  'bookings.confirm',
  'bookings.cancel',
  'quotes.view',
  'quotes.create',
  'drivers.view',
  'drivers.manage',
  'drivers.assign',
  'rides.view',
  'rides.manage',
  'customers.view',
  'customers.create',
  'customers.edit',
  'leads.view',
  'leads.create',
  'leads.edit',
  'leads.assign',
  'payments.view',
  'reports.view',
  'notifications.view',
  'branches.view',
  'inspection.view',
  'inspection.manage',
  'inspection.verify',
  'kyc.view',
  'kyc.verify',
  'vehicle.documents',
  'rides.ops.manage',
  'rides.support.manage',
];

const ACCOUNTANT_PERMISSIONS = [
  'payments.view',
  'payments.manage',
  'payments.refund',
  'invoices.view',
  'invoices.create',
  'invoices.manage',
  'reports.view',
  'reports.export',
  'finance.manage',
  'customers.view',
  'bookings.view',
  'notifications.view',
  'branches.view',
  'driver.payroll',
  'rides.settlements.manage',
];

const SALES_EXECUTIVE_PERMISSIONS = [
  'leads.view',
  'leads.create',
  'leads.edit',
  'leads.assign',
  'customers.view',
  'customers.create',
  'customers.edit',
  'bookings.view',
  'bookings.create',
  'quotes.view',
  'quotes.create',
  'vehicles.view',
  'drivers.view',
  'rides.view',
  'notifications.view',
  'branches.view',
];

const FLEET_MANAGER_PERMISSIONS = [
  'vehicles.view',
  'vehicles.manage',
  'drivers.view',
  'drivers.manage',
  'drivers.assign',
  'rides.view',
  'rides.manage',
  'bookings.view',
  'notifications.view',
  'branches.view',
  'inspection.view',
  'inspection.manage',
  'inspection.verify',
  'vehicle.documents',
  'driver.payroll',
  'rides.ops.manage',
  'rides.support.manage',
];

const BOOKING_AGENT_PERMISSIONS = [
  'bookings.view',
  'bookings.create',
  'bookings.edit',
  'bookings.confirm',
  'bookings.cancel',
  'quotes.view',
  'quotes.create',
  'customers.view',
  'customers.create',
  'vehicles.view',
  'drivers.view',
  'notifications.view',
  'branches.view',
  'inspection.view',
  'inspection.manage',
  'inspection.verify',
  'kyc.view',
];

const DISPATCHER_PERMISSIONS = [
  'bookings.view',
  'bookings.edit',
  'drivers.view',
  'drivers.assign',
  'rides.view',
  'rides.manage',
  'vehicles.view',
  'notifications.view',
  'branches.view',
  'inspection.view',
  'inspection.verify',
  'rides.ops.manage',
  'rides.support.manage',
];

const FINANCE_MANAGER_PERMISSIONS = [
  'payments.view',
  'payments.manage',
  'invoices.view',
  'invoices.create',
  'invoices.manage',
  'reports.view',
  'reports.export',
  'finance.manage',
  'notifications.view',
  'branches.view',
  'rides.settlements.manage',
];

/** Canonical tenant system roles kept in sync by the role-sync endpoint. */
export const SYSTEM_ROLE_DEFINITIONS: SystemRoleDefinition[] = [
  { name: 'Admin', description: 'Full access', permissions: [...ALL_PERMISSIONS] },
  { name: 'Vendor Admin', description: 'Marketplace seller owner: listings, bookings, payouts and disputes', permissions: VENDOR_ADMIN_PERMISSIONS },
  { name: 'Vendor Staff', description: 'Marketplace seller operations: bookings and handover', permissions: VENDOR_STAFF_PERMISSIONS },
  { name: 'Customer', description: 'Customer portal and subscription access', permissions: CUSTOMER_PERMISSIONS },
  { name: 'Driver', description: 'Driver / Chauffeur operational access', permissions: DRIVER_PERMISSIONS },
  { name: 'Branch Manager', description: 'Single-branch operations: bookings, CRM, fleet, dispatch and staff', permissions: BRANCH_MANAGER_PERMISSIONS },
  { name: 'Fleet Manager', description: 'Fleet, drivers, dispatch and ride operations', permissions: FLEET_MANAGER_PERMISSIONS },
  { name: 'Booking Agent', description: 'Reservations, quotes and customer booking support', permissions: BOOKING_AGENT_PERMISSIONS },
  { name: 'Dispatcher', description: 'Live dispatch, driver assignment and ride execution', permissions: DISPATCHER_PERMISSIONS },
  { name: 'Accountant', description: 'Payments, invoices, refunds and financial reporting', permissions: ACCOUNTANT_PERMISSIONS },
  { name: 'Sales Executive', description: 'Sales representative portal: leads, customers, quotes and fleet availability', permissions: SALES_EXECUTIVE_PERMISSIONS },
  { name: 'Finance Manager', description: 'SaaS billing, invoices and financial reporting', permissions: FINANCE_MANAGER_PERMISSIONS },
];

export function systemRoleDefinition(name: string): SystemRoleDefinition | undefined {
  return SYSTEM_ROLE_DEFINITIONS.find((definition) => definition.name === name);
}
