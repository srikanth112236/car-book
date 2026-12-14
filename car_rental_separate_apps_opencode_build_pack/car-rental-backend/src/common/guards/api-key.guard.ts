import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { IntegrationsService } from '../../settings/integrations.service';

/**
 * Tenant API-key authentication.
 *
 * API keys are hashed at rest and scoped to one company. The guard attaches a
 * synthetic AuthUser so normal service-layer tenant fences continue to apply.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(private readonly integrations: IntegrationsService) {}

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
    const req = context.switchToHttp().getRequest();
    const raw = String(req.headers['x-api-key'] || req.headers['authorization'] || '').replace(/^Bearer\s+/i, '').trim();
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
