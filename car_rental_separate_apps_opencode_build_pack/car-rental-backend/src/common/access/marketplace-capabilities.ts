import { PLATFORM_ROLES, TENANT_ROLES, normalizeRole, type CanonicalRole } from '../auth/roles';

/**
 * Marketplace capability matrix (Phase 0).
 *
 * Single source of truth for what each canonical role can do in the public
 * marketplace. Guards, the admin read endpoint and the UI all read from here.
 * Capabilities describe the product rule; the `permissions` strings on a
 * user's roles remain the tenant-level granularity on top.
 */
export const MARKETPLACE_CAPABILITY_KEY = 'marketplaceCapability';

export const MARKETPLACE_CAPABILITY_DEFINITIONS = [
  { key: 'marketplace.browse', group: 'Discover', label: 'Browse public marketplace', description: 'Search, view listings and compare vehicles without signing in.' },
  { key: 'marketplace.book', group: 'Discover', label: 'Book a vehicle or ride', description: 'Request or instantly confirm a marketplace booking as a guest or signed-in user.' },
  { key: 'marketplace.alerts.manage', group: 'Discover', label: 'Save search alerts', description: 'Save a search and get notified when matching supply is created.' },
  { key: 'marketplace.listings.create', group: 'Supply', label: 'Create listings or rides', description: 'Create vehicle listings and one-way rides for an approved seller.' },
  { key: 'marketplace.listings.edit_own', group: 'Supply', label: 'Edit own listings', description: 'Edit listings belonging to the seller workspace the user is attached to.' },
  { key: 'marketplace.listings.view_all', group: 'Supply', label: 'See all listings', description: 'Read every listing across the tenant or platform, including non-live statuses.' },
  { key: 'marketplace.listings.moderate', group: 'Supply', label: 'Approve, reject or suspend listings', description: 'Move listings through review and lifecycle states.' },
  { key: 'marketplace.bookings.view_own', group: 'Bookings', label: 'See own bookings', description: 'See bookings the user placed, or bookings for their own listing.' },
  { key: 'marketplace.bookings.view_all', group: 'Bookings', label: 'See all bookings', description: 'See every marketplace booking in the tenant or platform.' },
  { key: 'marketplace.bookings.accept', group: 'Bookings', label: 'Accept or decline bookings', description: 'Confirm, decline, start or complete marketplace bookings.' },
  { key: 'marketplace.bookings.cancel', group: 'Bookings', label: 'Cancel bookings', description: 'Cancel a marketplace booking from the seller or admin console.' },
  { key: 'marketplace.driver.view', group: 'Bookings', label: 'See driver details after confirmation', description: 'Driver and seller contact details are revealed only once a booking is confirmed.' },
  { key: 'marketplace.chat', group: 'Bookings', label: 'Chat inside a booking', description: 'Send and read messages in the booking-scoped thread.' },
  { key: 'marketplace.sellers.manage', group: 'Governance', label: 'Approve sellers and KYC', description: 'Review seller applications, KYC documents and lifecycle decisions.' },
  { key: 'marketplace.disputes.manage', group: 'Governance', label: 'Resolve disputes', description: 'Moderate reviews and resolve marketplace dispute cases.' },
  { key: 'marketplace.settlements.view', group: 'Governance', label: 'View settlements and payouts', description: 'See commission, ledger and payout summaries.' },
] as const;

export type MarketplaceCapability = (typeof MARKETPLACE_CAPABILITY_DEFINITIONS)[number]['key'];

export type MarketplaceRoleGroup = 'platform' | 'tenant' | 'vendor' | 'customer';

export interface MarketplaceRoleDefinition {
  key: CanonicalRole;
  label: string;
  group: MarketplaceRoleGroup;
}

export const MARKETPLACE_ROLE_DEFINITIONS: MarketplaceRoleDefinition[] = [
  { key: 'SUPERADMIN', label: 'Super Admin', group: 'platform' },
  { key: 'SUPPORT_ENGINEER', label: 'Support Engineer', group: 'platform' },
  { key: 'BILLING_MANAGER', label: 'Billing Manager', group: 'platform' },
  { key: 'SALES_PARTNER', label: 'Sales Partner', group: 'platform' },
  { key: 'TENANT_ADMIN', label: 'Tenant Admin', group: 'tenant' },
  { key: 'STAFF', label: 'Staff', group: 'tenant' },
  { key: 'SALES_EXECUTIVE', label: 'Sales Executive', group: 'tenant' },
  { key: 'SALES_REP', label: 'Sales Rep', group: 'tenant' },
  { key: 'DRIVER', label: 'Driver', group: 'tenant' },
  { key: 'CUSTOMER', label: 'Customer', group: 'customer' },
  { key: 'VENDOR_ADMIN', label: 'Vendor Admin', group: 'vendor' },
  { key: 'VENDOR_STAFF', label: 'Vendor Staff', group: 'vendor' },
];

const ALL_CAPABILITIES: MarketplaceCapability[] = MARKETPLACE_CAPABILITY_DEFINITIONS.map(
  (def) => def.key,
);

const CUSTOMER_BASE: MarketplaceCapability[] = [
  'marketplace.browse',
  'marketplace.book',
  'marketplace.alerts.manage',
  'marketplace.bookings.view_own',
  'marketplace.chat',
];

const ROLE_GRANTS: Record<CanonicalRole, MarketplaceCapability[]> = {
  SUPERADMIN: ALL_CAPABILITIES,
  SUPPORT_ENGINEER: [
    'marketplace.browse',
    'marketplace.alerts.manage',
    'marketplace.listings.view_all',
    'marketplace.bookings.view_all',
    'marketplace.driver.view',
    'marketplace.disputes.manage',
  ],
  BILLING_MANAGER: [
    'marketplace.browse',
    'marketplace.alerts.manage',
    'marketplace.bookings.view_all',
    'marketplace.settlements.view',
  ],
  SALES_PARTNER: ['marketplace.browse', 'marketplace.book', 'marketplace.alerts.manage'],
  TENANT_ADMIN: ALL_CAPABILITIES,
  STAFF: [
    'marketplace.browse',
    'marketplace.book',
    'marketplace.alerts.manage',
    'marketplace.listings.view_all',
    'marketplace.bookings.view_all',
    'marketplace.driver.view',
  ],
  SALES_EXECUTIVE: [...CUSTOMER_BASE],
  SALES_REP: [...CUSTOMER_BASE],
  DRIVER: [...CUSTOMER_BASE],
  CUSTOMER: [...CUSTOMER_BASE],
  VENDOR_ADMIN: [
    ...CUSTOMER_BASE,
    'marketplace.listings.create',
    'marketplace.listings.edit_own',
    'marketplace.bookings.accept',
    'marketplace.bookings.cancel',
    'marketplace.driver.view',
    'marketplace.disputes.manage',
    'marketplace.settlements.view',
  ],
  VENDOR_STAFF: [
    ...CUSTOMER_BASE,
    'marketplace.listings.create',
    'marketplace.listings.edit_own',
    'marketplace.bookings.accept',
    'marketplace.driver.view',
  ],
};

function canonicalOrNull(role?: string | null): CanonicalRole | null {
  const raw = String(role ?? '').trim();
  if (!raw) return null;
  return normalizeRole(raw);
}

/** Product capability check for a role string (case-insensitive, alias-aware). */
export function roleHasMarketplaceCapability(
  role: string | null | undefined,
  capability: MarketplaceCapability,
): boolean {
  const canonical = canonicalOrNull(role);
  if (!canonical) return false;
  return (ROLE_GRANTS[canonical] ?? []).includes(capability);
}

/** All capabilities granted to a role; empty for anonymous callers. */
export function capabilitiesForRole(role: string | null | undefined): MarketplaceCapability[] {
  const canonical = canonicalOrNull(role);
  if (!canonical) return [];
  return [...(ROLE_GRANTS[canonical] ?? [])];
}

export interface MarketplaceCapabilityMatrixPayload {
  capabilities: Array<{
    key: MarketplaceCapability;
    group: string;
    label: string;
    description: string;
  }>;
  roles: Array<MarketplaceRoleDefinition & { capabilities: MarketplaceCapability[] }>;
  matrix: Record<CanonicalRole, Record<MarketplaceCapability, boolean>>;
}

/** Read-only payload for the admin access-matrix page and API consumers. */
export function marketplaceCapabilityMatrix(): MarketplaceCapabilityMatrixPayload {
  const matrix = {} as Record<CanonicalRole, Record<MarketplaceCapability, boolean>>;
  for (const role of MARKETPLACE_ROLE_DEFINITIONS) {
    const grants = new Set(ROLE_GRANTS[role.key] ?? []);
    matrix[role.key] = Object.fromEntries(
      MARKETPLACE_CAPABILITY_DEFINITIONS.map((def) => [def.key, grants.has(def.key)]),
    ) as Record<MarketplaceCapability, boolean>;
  }
  return {
    capabilities: MARKETPLACE_CAPABILITY_DEFINITIONS.map((def) => ({ ...def })),
    roles: MARKETPLACE_ROLE_DEFINITIONS.map((role) => ({
      ...role,
      capabilities: [...(ROLE_GRANTS[role.key] ?? [])],
    })),
    matrix,
  };
}

/** Every canonical role covered by the matrix (4 platform + 8 tenant). */
export const MARKETPLACE_MATRIX_ROLE_KEYS: CanonicalRole[] = [
  ...PLATFORM_ROLES,
  ...TENANT_ROLES,
];
