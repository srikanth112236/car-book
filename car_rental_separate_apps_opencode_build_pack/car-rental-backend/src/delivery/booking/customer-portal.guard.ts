import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JwtService } from '@nestjs/jwt';
import type { CanActivate, ExecutionContext } from '@nestjs/common';
import { PortalService } from '../../portal/portal.service';

/**
 * Customer-portal bearer guard for the authenticated delivery booking routes.
 *
 * Controllers using this guard are marked `@Public()` at the class level so
 * the global staff JwtAuthGuard skips them; this guard then re-validates the
 * customer JWT, tenant lifecycle/revocation and CRM customer profile, and
 * attaches `req.user` (for the idempotency interceptor scope) plus
 * `req.portalCustomer`. Staff and rider tokens are rejected.
 */
@Injectable()
export class CustomerPortalGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly config: ConfigService,
    private readonly portal: PortalService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const req: any = context.switchToHttp().getRequest();
    const header = String(req?.headers?.authorization ?? '').trim();
    if (!/^Bearer\s+/i.test(header)) {
      throw new UnauthorizedException('Sign in to your customer account to continue');
    }
    const token = header.replace(/^Bearer\s+/i, '').trim();
    if (!token) throw new UnauthorizedException('Sign in to your customer account to continue');

    let payload: any;
    try {
      payload = await this.jwt.verifyAsync(token, {
        secret: this.config.get<string>('app.jwtAccessSecret'),
      });
    } catch {
      throw new UnauthorizedException('Invalid or expired customer session');
    }
    const role = String(payload?.role ?? '').trim().toUpperCase();
    const kind = String(payload?.kind ?? payload?.tokenType ?? '').trim().toLowerCase();
    if (
      role !== 'CUSTOMER' ||
      kind === 'rider' ||
      kind === 'delivery_rider' ||
      payload?.riderId
    ) {
      throw new ForbiddenException('Customer portal session required');
    }
    try {
      const method = String(req?.method || 'GET').toUpperCase();
      await this.portal.assertPortalSession(payload, {
        write: !['GET', 'HEAD', 'OPTIONS'].includes(method),
      });
    } catch (err: any) {
      if (err instanceof ForbiddenException || err instanceof UnauthorizedException) throw err;
      throw new UnauthorizedException('Invalid or expired customer session');
    }

    let customer: any;
    try {
      customer = await this.portal.customerForUser(payload);
    } catch (err: any) {
      if (err instanceof ForbiddenException) throw err;
      throw new ForbiddenException('Customer profile is not linked to this account');
    }

    payload.customerId = String(customer._id);
    req.user = payload;
    req.portalCustomer = {
      customerId: String(customer._id),
      companyId: String(customer.companyId || payload.companyId),
      name: String(customer.name || payload.name || 'Customer'),
      ...(customer.email ? { email: String(customer.email) } : {}),
      phone: String(customer.phone || payload.phone || ''),
    };
    return true;
  }
}
