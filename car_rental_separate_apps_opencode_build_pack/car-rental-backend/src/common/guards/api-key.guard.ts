import {
  CanActivate,
  ExecutionContext,
  Injectable,
  SetMetadata,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IntegrationsService } from '../../settings/integrations.service';

/**
 * Marks routes that authenticate with a tenant API key through ApiKeyGuard.
 * The guard is registered globally before JwtAuthGuard so API-key-only clients
 * have `req.user` populated before lifecycle, MFA and entitlement guards run.
 */
export const API_KEY_AUTH_KEY = 'apiKeyAuth';
export const AllowApiKey = () => SetMetadata(API_KEY_AUTH_KEY, true);

/**
 * Tenant API-key authentication.
 *
 * API keys are hashed at rest and scoped to one company. The guard attaches a
 * synthetic AuthUser so normal service-layer tenant fences continue to apply.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly integrations: IntegrationsService,
    private readonly reflector: Reflector,
  ) {}

  private permissionsForScopes(scopes: string[]): string[] {
    if (!scopes.length || scopes.includes('*')) return scopes.length ? ['*'] : ['bookings.view'];
    const permissions = new Set<string>();
    for (const scope of scopes) {
      if (scope === 'read') {
        ['bookings', 'vehicles', 'customers', 'invoices', 'payments', 'reports'].forEach((resource) => permissions.add(`${resource}.view`));
        continue;
      }
      const [resource, action = 'read'] = String(scope).split(':');
      if (!resource) continue;
      permissions.add(`${resource}.view`);
      if (action === 'write' || action === 'manage') {
        permissions.add(`${resource}.create`);
        permissions.add(`${resource}.manage`);
      }
    }
    return [...permissions];
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const allowApiKey = this.reflector.getAllAndOverride<boolean>(API_KEY_AUTH_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (!allowApiKey) return true;

    const req = context.switchToHttp().getRequest();
    // Controller-level @UseGuards(ApiKeyGuard) may run after the global guard.
    if (req.user?.isApiKey) return true;

    const raw = String(req.headers['x-api-key'] || req.headers['authorization'] || '')
      .replace(/^Bearer\s+/i, '')
      .trim();
    if (!raw) throw new UnauthorizedException('API key is required');
    const key = await this.integrations.authenticate(raw, {
      ip: req.ip || req.headers['x-forwarded-for'],
      path: req.originalUrl || req.url,
      method: req.method,
    });
    if (!key) throw new UnauthorizedException('Invalid or inactive API key');

    req.apiKey = key;
    req.user = {
      sub: `api:${key._id}`,
      email: `api:${key.prefix}`,
      role: 'API_CLIENT',
      companyId: key.companyId,
      branchIds: [],
      allBranches: true,
      permissions: this.permissionsForScopes(Array.isArray(key.scopes) ? key.scopes : []),
      isTenantAdmin: false,
      isApiKey: true,
    };
    return true;
  }
}
