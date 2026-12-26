import type { RideAuthScheme } from '../contracts/ride-contract-headers';
import { RIDE_ADMIN_PERMISSIONS, type RideAdminPermission } from '../contracts/ride-domain';
import type { RideRouteContract } from '../contracts/ride-route-manifest';

/**
 * Local Rides principal/capability matrix - Phase 0 lock.
 *
 * Mirrors the delivery RBAC matrix pattern: route scope is derived from the
 * route manifest auth/tag so route metadata tests and runtime scoping tests
 * share one source of truth. Admin permissions listed here are PROPOSED for
 * Phase 1+ controllers; they are not yet registered in ALL_PERMISSIONS.
 */
export type RidePrincipal =
  | 'anonymous'
  | 'customerA'
  | 'customerB'
  | 'riderA'
  | 'riderB'
  | 'tenantAdminA'
  | 'tenantStaffNoOpsA'
  | 'tenantAdminB'
  | 'webhookSigner';

export type RideRouteScope = 'public' | 'customerOwn' | 'riderOwn' | 'admin' | 'webhook';

export interface RidePrincipalPolicy {
  description: string;
  companyId?: string;
  customerId?: string;
  riderId?: string;
  scopes: Record<RideRouteScope, boolean>;
  /** Cross-tenant/cross-customer/cross-rider resource access is always denied. */
  crossTenantAccess: false;
}

export const RIDE_PRINCIPAL_MATRIX: Record<RidePrincipal, RidePrincipalPolicy> = {
  anonymous: {
    description: 'No token; public serviceability/quote and track-by-valid-signed-token only',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  customerA: {
    description: 'Customer-namespace JWT for customer_a; own rides/pass/payment only',
    companyId: 'comp_a',
    customerId: 'cust_a',
    scopes: { public: true, customerOwn: true, riderOwn: false, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  customerB: {
    description: 'Customer-namespace JWT for customer_b; cannot act on customer_a rides',
    companyId: 'comp_a',
    customerId: 'cust_b',
    scopes: { public: true, customerOwn: true, riderOwn: false, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  riderA: {
    description: 'Rider-namespace JWT for rider_a; own offers/rides/finance only',
    companyId: 'comp_a',
    riderId: 'rider_a',
    scopes: { public: true, customerOwn: false, riderOwn: true, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  riderB: {
    description: 'Rider-namespace JWT for rider_b; cannot act on rider_a offers/rides',
    companyId: 'comp_a',
    riderId: 'rider_b',
    scopes: { public: true, customerOwn: false, riderOwn: true, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  tenantAdminA: {
    description: 'Tenant admin in comp_a holding rides.* admin permissions',
    companyId: 'comp_a',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: true, webhook: false },
    crossTenantAccess: false,
  },
  tenantStaffNoOpsA: {
    description: 'Tenant staff without rides.* admin permissions',
    companyId: 'comp_a',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, webhook: false },
    crossTenantAccess: false,
  },
  tenantAdminB: {
    description: 'Tenant admin in comp_b; cannot read/modify comp_a rides even with same IDs',
    companyId: 'comp_b',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: true, webhook: false },
    crossTenantAccess: false,
  },
  webhookSigner: {
    description: 'Gateway/dev webhook caller with valid signature + timestamp; no customer/rider/admin scopes',
    scopes: { public: false, customerOwn: false, riderOwn: false, admin: false, webhook: true },
    crossTenantAccess: false,
  },
};

export function canAccessRideScope(principal: RidePrincipal, scope: RideRouteScope): boolean {
  return RIDE_PRINCIPAL_MATRIX[principal]?.scopes[scope] === true;
}

export function rideRouteScope(route: Pick<RideRouteContract, 'auth' | 'tag' | 'path'>): RideRouteScope {
  const auth: RideAuthScheme = route.auth;
  if (auth === 'webhookSignature') return 'webhook';
  if (auth === 'public') return 'public';
  if (auth === 'customerBearer') return 'customerOwn';
  if (auth === 'riderBearer') return 'riderOwn';
  if (auth === 'bearerAuth' && route.path.startsWith('/api/v1/admin/rides')) return 'admin';
  throw new Error(`Unclassified rides route scope: ${auth} ${route.tag} ${route.path}`);
}

/** Admin route -> required permission. Every bearerAuth admin route must map. */
export function expectedRidePermissionForRoute(
  route: Pick<RideRouteContract, 'auth' | 'tag' | 'path'>,
): RideAdminPermission | undefined {
  if (route.auth !== 'bearerAuth') return undefined;
  const path = route.path;
  if (path.includes('/zones')) return 'rides.zones.manage';
  if (path.includes('/rate-cards')) return 'rides.ratecards.manage';
  if (path.includes('/pass/config')) return 'rides.settlements.manage';
  if (path.includes('/settlements')) return 'rides.settlements.manage';
  if (path.includes('/support')) return 'rides.support.manage';
  if (path.includes('/disputes')) return 'rides.disputes.manage';
  if (path.includes('/sos')) return 'rides.ops.manage';
  if (path.includes('/penalties')) return 'rides.compliance.manage';
  if (path.includes('/riders/')) return 'rides.compliance.manage';
  if (path.endsWith('/live') || path.includes('/reassign') || path.includes('/cancel') || path === '/api/v1/admin/rides/{id}') {
    return 'rides.ops.manage';
  }
  // Unmapped admin routes intentionally return undefined; the contract spec
  // fails on undefined so new admin endpoints cannot skip permission design.
  return undefined;
}

export function isKnownRideAdminPermission(value: string): value is RideAdminPermission {
  return (RIDE_ADMIN_PERMISSIONS as readonly string[]).includes(value);
}

/**
 * Resource ownership rules shared by security tests and Phase 1+ services:
 * - admin/tenant scope key is `companyId`
 * - customer scope is `(companyId, customerId)` from the customer JWT
 * - rider scope is `(companyId, riderId)` from the rider JWT
 * - public tracking requires signed token rideId/companyId + stored hash match
 */
export const RIDE_RESOURCE_OWNERSHIP = {
  adminTenantKey: 'companyId',
  customerOwnership: { companyId: 'companyId', customerId: 'customerId' },
  riderOwnership: { companyId: 'companyId', riderId: 'riderId' },
  publicTracking: ['rideId', 'companyId', 'tokenHash', 'expiresAt', 'revokedAt'],
} as const;
