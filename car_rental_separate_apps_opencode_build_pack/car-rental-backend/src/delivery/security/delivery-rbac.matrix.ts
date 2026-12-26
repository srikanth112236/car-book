import type { DeliveryRouteAuth, DeliveryRouteContract } from '../contracts/delivery-route-manifest';

/**
 * Delivery platform principal/capability matrix (Chunk 7.3).
 *
 * Principal classes describe the identity namespace + workspace/permission
 * scope a caller must hold; route scope is derived from the route manifest
 * auth/tag so route metadata tests and runtime scoping tests share one matrix.
 */
export type DeliveryPrincipal =
  | 'anonymous'
  | 'customerWithTrackingToken'
  | 'customerA'
  | 'riderA'
  | 'riderB'
  | 'tenantAdminA'
  | 'tenantStaffNoOpsA'
  | 'tenantAdminB'
  | 'vendorA'
  | 'vendorB'
  | 'webhookSigner';

export type DeliveryRouteScope = 'public' | 'customerOwn' | 'riderOwn' | 'admin' | 'seller' | 'webhook';

export interface DeliveryPrincipalPolicy {
  description: string;
  companyId?: string;
  sellerId?: string;
  riderId?: string;
  scopes: Record<DeliveryRouteScope, boolean>;
  /** Cross-tenant/cross-rider/cross-seller resource reads are always denied. */
  crossTenantAccess: false;
}

export const DELIVERY_PRINCIPAL_MATRIX: Record<DeliveryPrincipal, DeliveryPrincipalPolicy> = {
  anonymous: {
    description: 'No staff/rider/customer JWT; public catalog/serviceability/quote/lookup/signup/track-by-valid-token only',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  customerWithTrackingToken: {
    description: 'Guest customer presenting a valid job-scoped tracking token',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  customerA: {
    description: 'Authenticated customer portal JWT bound to customer_a / comp_a (books and lists only own deliveries)',
    companyId: 'comp_a',
    scopes: { public: true, customerOwn: true, riderOwn: false, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  riderA: {
    description: 'Rider-namespace JWT bound to rider_a / comp_a (own jobs/docs/earnings only)',
    companyId: 'comp_a',
    riderId: 'rider_a',
    scopes: { public: true, customerOwn: false, riderOwn: true, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  riderB: {
    description: 'Rider-namespace JWT bound to rider_b / comp_a (cannot act on rider_a IDs)',
    companyId: 'comp_a',
    riderId: 'rider_b',
    scopes: { public: true, customerOwn: false, riderOwn: true, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  tenantAdminA: {
    description: 'Tenant owner/admin in comp_a with wildcard/settings.manage scope',
    companyId: 'comp_a',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: true, seller: true, webhook: false },
    crossTenantAccess: false,
  },
  tenantStaffNoOpsA: {
    description: 'Tenant staff in comp_a without settings.manage marketplace/ops permissions',
    companyId: 'comp_a',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, seller: false, webhook: false },
    crossTenantAccess: false,
  },
  tenantAdminB: {
    description: 'Tenant owner/admin in comp_b (cannot read/modify comp_a rows even with same IDs)',
    companyId: 'comp_b',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: true, seller: true, webhook: false },
    crossTenantAccess: false,
  },
  vendorA: {
    description: 'Vendor workspace user bound to seller SEL-A in comp_a (seller-owned jobs only)',
    companyId: 'comp_a',
    sellerId: 'SEL-A',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, seller: true, webhook: false },
    crossTenantAccess: false,
  },
  vendorB: {
    description: 'Vendor workspace user bound to seller SEL-B in comp_a (cannot act on SEL-A jobs)',
    companyId: 'comp_a',
    sellerId: 'SEL-B',
    scopes: { public: true, customerOwn: false, riderOwn: false, admin: false, seller: true, webhook: false },
    crossTenantAccess: false,
  },
  webhookSigner: {
    description: 'Provider webhook caller with valid HMAC signature + timestamp; no staff/rider/customer scopes',
    scopes: { public: false, customerOwn: false, riderOwn: false, admin: false, seller: false, webhook: true },
    crossTenantAccess: false,
  },
};

export function canAccessDeliveryScope(principal: DeliveryPrincipal, scope: DeliveryRouteScope): boolean {
  return DELIVERY_PRINCIPAL_MATRIX[principal]?.scopes[scope] === true;
}

export function routeScope(route: Pick<DeliveryRouteContract, 'auth' | 'tag' | 'path'>): DeliveryRouteScope {
  if (route.auth === 'webhookSignature') return 'webhook';
  if (route.auth === 'riderBearer') return 'riderOwn';
  if (route.auth === 'customerBearer') return 'customerOwn';
  if (route.auth === 'public') return 'public';
  if (route.tag === 'delivery-seller' || route.path.startsWith('/api/v1/seller/')) return 'seller';
  if (route.path.startsWith('/api/v1/admin/')) return 'admin';
  throw new Error(`Unclassified delivery route scope: ${route.auth} ${route.tag} ${route.path}`);
}

export function expectedPermissionForRoute(
  route: Pick<DeliveryRouteContract, 'auth' | 'tag' | 'path'> & { method?: string },
): string | undefined {
  if (route.auth !== 'bearerAuth') return undefined;
  if (route.tag === 'delivery-seller' || route.path.startsWith('/api/v1/seller/')) {
    return 'marketplace.listings.view';
  }
  if (route.path.startsWith('/api/v1/admin/rewards')) {
    if (route.path.endsWith('/revoke')) return 'rewards.grants.adjust';
    if (route.path.endsWith('/simulate')) return 'rewards.view';
    const method = String(route.method ?? '').toUpperCase();
    if (method === 'GET') return 'rewards.view';
    return 'rewards.manage';
  }
  if (route.path.startsWith('/api/v1/admin/')) return 'settings.manage';
  return undefined;
}

/**
 * Resource ownership rules shared by security tests and services:
 * - admin/tenant scope key is `companyId`
 * - customer scope key is `(companyId, customerId/userId)` from the customer JWT
 * - rider scope key is `(companyId, riderId)` from the rider JWT
 * - seller scope key is `(ownerCompanyId, sellerId)` resolved inside the workspace
 * - public tracking requires signed token jobId/companyId + stored hash match
 */
export const DELIVERY_RESOURCE_OWNERSHIP = {
  adminTenantKey: 'companyId',
  customerOwnership: { companyId: 'companyId', customerId: 'customerId', userId: 'customerUserId' },
  riderOwnership: { companyId: 'companyId', riderId: 'riderId' },
  sellerOwnership: { workspaceCompanyId: 'ownerCompanyId', sellerId: 'sellerId' },
  publicTracking: ['jobId', 'companyId', 'tokenHash', 'expiresAt', 'revokedAt'],
} as const;

export function routeAuthFromManifest(route: DeliveryRouteContract): DeliveryRouteAuth {
  return route.auth;
}
