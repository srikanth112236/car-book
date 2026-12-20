import { Reflector } from '@nestjs/core';
import { GUARDS_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY, IS_PUBLIC_KEY } from '../common/decorators/auth.decorators';
import { ALL_PERMISSIONS } from '../roles/dto/role.dto';
import {
  MARKETPLACE_CAPABILITY_DEFINITIONS,
  MARKETPLACE_CAPABILITY_KEY,
} from '../common/access/marketplace-capabilities';
import { MarketplaceCapabilityGuard } from '../common/guards/marketplace-capability.guard';
import { MarketplaceController } from './marketplace.controller';
import { MarketplaceListingsController } from './listings/marketplace-listings.controller';
import { MarketplaceCatalogController } from './catalog/marketplace-catalog.controller';
import { MarketplaceSellerBookingsController } from './bookings/marketplace-seller-bookings.controller';
import { MarketplaceCustomerController } from './bookings/marketplace-customer.controller';
import { MarketplaceSettlementsController } from './settlements/marketplace-settlements.controller';
import { MarketplaceTrustController, MarketplaceTrustPublicController } from './trust/marketplace-trust.controller';
import { MarketplaceRidesController, MarketplaceRidesPublicController } from './rides/marketplace-rides.controller';
import { MarketplacePoolController, MarketplacePoolPublicController } from './pool/marketplace-pool.controller';
import { MarketplaceEnterpriseController } from './enterprise/marketplace-enterprise.controller';

const CONTROLLERS = [
  MarketplaceController,
  MarketplaceListingsController,
  MarketplaceCatalogController,
  MarketplaceSellerBookingsController,
  MarketplaceCustomerController,
  MarketplaceSettlementsController,
  MarketplaceTrustController,
  MarketplaceTrustPublicController,
  MarketplaceRidesController,
  MarketplaceRidesPublicController,
  MarketplacePoolController,
  MarketplacePoolPublicController,
  MarketplaceEnterpriseController,
];

const GUARDED_CONTROLLERS = [
  MarketplaceController,
  MarketplaceListingsController,
  MarketplaceSellerBookingsController,
  MarketplaceSettlementsController,
  MarketplaceTrustController,
  MarketplaceRidesController,
  MarketplacePoolController,
  MarketplaceEnterpriseController,
];

const CAPABILITY_KEYS = MARKETPLACE_CAPABILITY_DEFINITIONS.map((def) => def.key) as string[];

function routeHandlers(controller: any): string[] {
  return Object.getOwnPropertyNames(controller.prototype).filter((name) => {
    if (name === 'constructor') return false;
    const fn = controller.prototype[name];
    if (typeof fn !== 'function') return false;
    return Reflect.getMetadata(PATH_METADATA, fn) !== undefined;
  });
}

/**
 * Phase 8: every marketplace handler is public or permission-guarded, every
 * authenticated controller also runs MarketplaceCapabilityGuard, every
 * non-public handler (and every portal handler with internal JWT auth) maps
 * to a valid capability from the single matrix.
 */
describe('marketplace guard coverage', () => {
  const reflector = new Reflector();

  for (const controller of CONTROLLERS) {
    const handlers = routeHandlers(controller);

    it(`${controller.name}: every handler is public or permission-guarded`, () => {
      const offenders: string[] = [];
      for (const handler of handlers) {
        const fn = controller.prototype[handler as keyof typeof controller.prototype] as any;
        const isPublic = reflector.get<boolean>(IS_PUBLIC_KEY, fn);
        const permissions = reflector.get<string[]>(PERMISSIONS_KEY, fn);
        if (!isPublic && !(permissions && permissions.length > 0)) offenders.push(handler);
      }
      expect(offenders).toEqual([]);
    });

    it(`${controller.name}: every declared permission exists in the catalogue`, () => {
      const unknown: { handler: string; permission: string }[] = [];
      for (const handler of handlers) {
        const fn = controller.prototype[handler as keyof typeof controller.prototype] as any;
        const permissions = reflector.get<string[]>(PERMISSIONS_KEY, fn) ?? [];
        for (const permission of permissions) {
          if (!ALL_PERMISSIONS.includes(permission)) unknown.push({ handler, permission });
        }
      }
      expect(unknown).toEqual([]);
    });
  }

  it('applies MarketplaceCapabilityGuard at the class level on authenticated controllers', () => {
    for (const controller of GUARDED_CONTROLLERS) {
      const guards = Reflect.getMetadata(GUARDS_METADATA, controller) ?? [];
      expect(guards).toContain(MarketplaceCapabilityGuard);
    }
  });

  it('maps every authenticated handler to a valid capability', () => {
    const offenders: string[] = [];
    for (const controller of [...GUARDED_CONTROLLERS, MarketplaceCustomerController]) {
      for (const handler of routeHandlers(controller)) {
        const fn = controller.prototype[handler as keyof typeof controller.prototype] as any;
        const isPublic = reflector.get<boolean>(IS_PUBLIC_KEY, fn);
        const capability = reflector.get<any>(MARKETPLACE_CAPABILITY_KEY, fn);
        // Public discovery/booking routes stay anonymous; portal handlers are
        // @Public at the guard level but enforce capabilities inside portalUser.
        if (isPublic && controller !== MarketplaceCustomerController) {
          if (controller === MarketplaceController && handler === 'registerSeller') continue;
          offenders.push(`${controller.name}.${handler}: unexpected public marker`);
          continue;
        }
        if (!capability) {
          offenders.push(`${controller.name}.${handler}: missing capability`);
          continue;
        }
        const list = Array.isArray(capability) ? capability : [capability];
        if (list.length === 0) offenders.push(`${controller.name}.${handler}: empty capability list`);
        for (const key of list) {
          if (!CAPABILITY_KEYS.includes(String(key))) {
            offenders.push(`${controller.name}.${handler}: unknown capability ${String(key)}`);
          }
        }
      }
    }
    expect(offenders).toEqual([]);
  });
});
