import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Injectable,
  SetMetadata,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  MARKETPLACE_CAPABILITY_KEY,
  roleHasMarketplaceCapability,
  type MarketplaceCapability,
} from '../access/marketplace-capabilities';

export type MarketplaceCapabilityRequirement = MarketplaceCapability | MarketplaceCapability[];

/**
 * Marks a handler (or controller) as requiring a marketplace capability.
 * Pass an array when any one of several capabilities is enough (e.g. read-own
 * OR read-all). Use together with `@UseGuards(MarketplaceCapabilityGuard)`.
 */
export const RequireMarketplaceCapability = (capability: MarketplaceCapabilityRequirement) =>
  SetMetadata(MARKETPLACE_CAPABILITY_KEY, capability);

/**
 * Enforces the marketplace capability matrix on top of permission guards.
 * Platform super admins and wildcard (`*`) permission holders are allowed;
 * anonymous callers never qualify.
 */
@Injectable()
export class MarketplaceCapabilityGuard implements CanActivate {
  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const required = this.reflector.getAllAndOverride<MarketplaceCapabilityRequirement | undefined>(
      MARKETPLACE_CAPABILITY_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!required) return true;
    const list = Array.isArray(required) ? required : [required];
    const request = context.switchToHttp().getRequest();
    const user = request?.user;
    if (!user) return false;
    if (user.isPlatformSuperAdmin === true) return true;
    if (Array.isArray(user.permissions) && user.permissions.includes('*')) return true;
    if (list.some((capability) => roleHasMarketplaceCapability(user.role, capability))) return true;
    throw new ForbiddenException(`Missing marketplace capability: ${list.join(' or ')}`);
  }
}
