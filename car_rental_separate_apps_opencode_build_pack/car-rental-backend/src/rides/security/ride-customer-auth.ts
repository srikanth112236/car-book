import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  Optional,
  UnauthorizedException,
  createParamDecorator,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import { InjectConnection } from '@nestjs/mongoose';
import type { Connection } from 'mongoose';
import {
  assertUserPrincipalActive,
  resolveJwtAccessSecret,
} from '../../common/security/principal-status-check';

export interface RideCustomerPrincipal {
  customerId: string;
  companyId: string;
  userId?: string;
  phone?: string;
}

const STAFF_ROLES = new Set(['admin', 'super_admin', 'staff', 'owner', 'manager', 'branch_manager', 'agent']);

/** Verify a customer-namespace bearer token and return its principal. */
export async function verifyRideCustomerBearerToken(
  token: string,
  jwt: JwtService,
  config?: ConfigService,
  connection?: Connection,
): Promise<RideCustomerPrincipal> {
  if (!token) throw new UnauthorizedException('Customer bearer token is required');
  const secret = resolveJwtAccessSecret(config);
  let payload: any;
  try {
    payload = await jwt.verifyAsync(token, { secret });
  } catch {
    throw new UnauthorizedException('Invalid or expired customer token');
  }

  const role = String(payload?.role || payload?.userType || '').trim().toLowerCase();
  const kind = String(payload?.kind || payload?.tokenType || '').trim().toLowerCase();
  const roles = Array.isArray(payload?.roles)
    ? payload.roles.map((entry: any) => String(entry ?? '').trim().toLowerCase())
    : [];

  if (
    kind === 'rider' ||
    kind === 'delivery_rider' ||
    role === 'rider' ||
    role === 'delivery_rider' ||
    roles.includes('rider') ||
    roles.includes('delivery_rider')
  ) {
    throw new ForbiddenException('Rider tokens cannot access customer routes');
  }

  const isCustomer =
    kind === 'customer' ||
    kind === 'customer_portal' ||
    role === 'customer' ||
    roles.includes('customer') ||
    payload?.isCustomer === true;
  const staffLike = STAFF_ROLES.has(role) || roles.some((entry: string) => STAFF_ROLES.has(entry));
  const customerId = String(payload?.customerId || payload?.customer_id || '').trim();
  if (!isCustomer) {
    if (staffLike || !customerId) {
      throw new ForbiddenException('Staff or non-customer tokens cannot access customer routes');
    }
  }
  if (staffLike && !isCustomer) {
    throw new ForbiddenException('Staff tokens cannot access customer routes');
  }
  const companyId = String(payload?.companyId || '').trim();
  if (!customerId || !companyId) {
    throw new ForbiddenException('Customer token is missing customerId or companyId');
  }
  await assertUserPrincipalActive(connection, {
    userId: payload?.sub ? String(payload.sub) : undefined,
    payload,
  });
  return {
    customerId,
    companyId,
    ...(payload?.sub ? { userId: String(payload.sub) } : {}),
    ...(payload?.phone ? { phone: String(payload.phone) } : {}),
  };
}

/**
 * Optional customer identity for public routes that enrich responses when a
 * customer bearer is present (e.g. pass-aware quotes). Never throws: absent,
 * invalid, rider-namespace or staff tokens simply yield `null` so the public
 * response is returned without customer-specific entitlements.
 */
export async function tryResolveRideCustomerFromAuthorization(
  authorization: string | undefined,
  jwt: JwtService,
  config?: ConfigService,
  connection?: Connection,
): Promise<RideCustomerPrincipal | null> {
  if (typeof authorization !== 'string' || !/^Bearer\s+/i.test(authorization)) return null;
  const token = authorization.replace(/^Bearer\s+/i, '').trim();
  if (!token) return null;
  try {
    return await verifyRideCustomerBearerToken(token, jwt, config, connection);
  } catch {
    return null;
  }
}

/**
 * Local Rides customer-namespace bearer authentication (Phase 2.3).
 *
 * Only customer JWTs (`kind`/`role`/`roles` customer or a customerId-bearing
 * portal token) are accepted on `/api/v1/portal/rides/*`. Rider-namespace and
 * staff tokens are rejected so auth namespaces stay isolated.
 */
@Injectable()
export class RideCustomerBearerGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config?: ConfigService,
    @Optional() @InjectConnection() private readonly connection?: Connection,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req = context.switchToHttp().getRequest();
    const header = req?.headers?.authorization;
    if (typeof header !== 'string' || !/^Bearer\s+/i.test(header)) {
      throw new UnauthorizedException('Customer bearer token is required');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Customer bearer token is required');
    const principal = await verifyRideCustomerBearerToken(
      token,
      this.jwt,
      this.config,
      this.connection,
    );
    req.rideCustomer = principal;
    return true;
  }
}

export const CurrentRideCustomer = createParamDecorator(
  (_data: unknown, ctx: ExecutionContext): RideCustomerPrincipal => {
    return ctx.switchToHttp().getRequest().rideCustomer;
  },
);
