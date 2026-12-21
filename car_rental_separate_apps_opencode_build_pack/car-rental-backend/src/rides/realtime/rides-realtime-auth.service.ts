import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { hashRideTrackingToken, verifyRideTrackingToken } from '../trip/ride-tracking.rules';
import type { RideRealtimePrincipal } from './rides-realtime.types';

export class RidesRealtimeAuthError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.name = 'RidesRealtimeAuthError';
    this.code = code;
  }
}

const RIDER_KINDS = new Set(['rider', 'delivery_rider', 'deliveryRider']);
const CUSTOMER_KINDS = new Set(['customer', 'customer_portal', 'customerportal']);
const SUPPORT_ROLES = new Set(['support', 'support_engineer', 'support_agent', 'csr']);
const OPS_ROLES = new Set([
  'admin',
  'administrator',
  'tenant_admin',
  'tenantadmin',
  'superadmin',
  'super_admin',
  'super-admin',
  'platform_admin',
  'platformadmin',
  'staff',
  'owner',
  'manager',
  'branch_manager',
  'ops',
  'operations',
  'dispatcher',
  'dispatch',
  'rides_ops',
  'rides_admin',
]);
const OPS_PERMISSIONS = new Set([
  '*',
  'settings.manage',
  'rides.view',
  'rides.ops.manage',
  'rides.settlements.manage',
  'rides.zones.manage',
  'rides.ratecards.manage',
  'rides.compliance.manage',
  'rides.disputes.manage',
  'rides.pass.manage',
]);

function normalizeList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.map((entry) => String(entry ?? '').trim().toLowerCase()).filter(Boolean);
  }
  if (typeof value === 'string' && value.trim()) {
    return [value.trim().toLowerCase()];
  }
  return [];
}

/**
 * Normalize verified JWT claims into a rides-scoped realtime principal.
 * Rider, customer and staff namespaces stay isolated just like HTTP routes.
 */
export function normalizeRideRealtimeClaims(
  claims: Record<string, any>,
): RideRealtimePrincipal {
  if (!claims || typeof claims !== 'object' || Array.isArray(claims)) {
    throw new Error('AUTH_INVALID: claims missing');
  }
  const companyId = String(claims.companyId || '').trim();
  if (!companyId) throw new Error('AUTH_INVALID: companyId missing');
  const roleRaw = String(claims.role || claims.userType || '').trim().toLowerCase();
  const kind = String(claims.kind || claims.tokenType || claims.type || '').trim().toLowerCase();
  const roles = normalizeList(claims.roles);
  const allRoles = [...new Set([...(roleRaw ? [roleRaw] : []), ...roles])];
  const permissions = Array.isArray(claims.permissions)
    ? claims.permissions.map((entry: any) => String(entry ?? '').trim()).filter(Boolean)
    : [];
  const userId = String(claims.sub || claims.userId || claims.id || '').trim();
  const riderId = String(claims.riderId || claims.deliveryRiderId || '').trim();
  const customerId = String(claims.customerId || claims.customer_id || '').trim();
  const phone = String(claims.phone || '').trim();

  const isRider =
    RIDER_KINDS.has(kind) ||
    RIDER_KINDS.has(roleRaw) ||
    roles.some((role) => RIDER_KINDS.has(role));
  if (isRider) {
    if (!riderId) throw new Error('AUTH_INVALID: riderId missing');
    return {
      role: 'rider',
      companyId,
      riderId,
      ...(userId ? { userId } : {}),
      ...(phone ? { phone } : {}),
      roles: allRoles,
    };
  }

  const isCustomer =
    CUSTOMER_KINDS.has(kind) ||
    CUSTOMER_KINDS.has(roleRaw) ||
    roles.some((role) => CUSTOMER_KINDS.has(role)) ||
    claims.isCustomer === true ||
    roleRaw === 'user';
  if (isCustomer) {
    if (!customerId) throw new Error('AUTH_INVALID: customerId missing');
    return {
      role: 'customer',
      companyId,
      customerId,
      ...(userId ? { userId } : {}),
      ...(phone ? { phone } : {}),
      roles: allRoles,
    };
  }

  const isSupport = allRoles.some((role) => SUPPORT_ROLES.has(role));
  const isOps =
    allRoles.some((role) => OPS_ROLES.has(role)) ||
    kind === 'admin' ||
    permissions.some((permission) => OPS_PERMISSIONS.has(permission));
  if (isSupport || isOps) {
    return {
      role: isSupport ? 'support' : 'admin',
      companyId,
      ...(userId ? { userId } : {}),
      roles: allRoles,
      permissions,
    };
  }

  throw new Error(`AUTH_INVALID: role '${roleRaw || 'unknown'}' is not permitted on rides realtime`);
}

/**
 * Verifies the token presented on the /rides Socket.IO handshake:
 * rider JWT, customer JWT, ops/support staff JWT or an HMAC ride-scoped share
 * tracking token (restricted to its single ride and checked against the
 * stored share hash in the subscribe handler).
 */
@Injectable()
export class RidesRealtimeAuthService {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
  ) {}

  async authenticate(token: string): Promise<RideRealtimePrincipal> {
    const raw = typeof token === 'string' ? token.trim() : '';
    if (!raw) throw new RidesRealtimeAuthError('AUTH_REQUIRED', 'Authentication token is required');
    if (raw.split('.').length === 2) {
      try {
        const tracking = verifyRideTrackingToken(raw, { env: process.env });
        return {
          role: 'tracking',
          companyId: tracking.companyId,
          trackingRideId: tracking.rideId,
          trackingTokenHash: hashRideTrackingToken(raw),
        };
      } catch {
        throw new RidesRealtimeAuthError('AUTH_INVALID', 'Authentication token is invalid');
      }
    }
    const secret =
      this.config?.get<string>('app.jwtAccessSecret') ||
      process.env.JWT_ACCESS_SECRET ||
      'wheelhouse-dev-secret-change-me';
    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(raw, { secret });
    } catch (error: any) {
      const expired = String(error?.name || '').toLowerCase().includes('expired');
      throw new RidesRealtimeAuthError(
        expired ? 'AUTH_TOKEN_EXPIRED' : 'AUTH_INVALID',
        expired ? 'Authentication token has expired' : 'Authentication token is invalid',
      );
    }
    try {
      return normalizeRideRealtimeClaims(payload as Record<string, any>);
    } catch (error: any) {
      throw new RidesRealtimeAuthError('AUTH_INVALID', String(error?.message || 'Invalid claims'));
    }
  }
}
