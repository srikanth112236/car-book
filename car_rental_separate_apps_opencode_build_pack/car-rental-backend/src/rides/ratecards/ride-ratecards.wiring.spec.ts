import { PATH_METADATA } from '@nestjs/common/constants';
import { PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideRateCardsAdminController } from './ride-ratecards.admin.controller';

describe('rides rate-card controller wiring (Phase 1.2)', () => {
  it('wires admin rate-card controller to path, permission and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideRateCardsAdminController)).toBe('admin/rides/rate-cards');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideRateCardsAdminController)).toEqual(['rides.ratecards.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideRateCardsAdminController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(typeof RideRateCardsAdminController.prototype.listRateCards).toBe('function');
    expect(typeof RideRateCardsAdminController.prototype.createRateCard).toBe('function');
    expect(typeof RideRateCardsAdminController.prototype.getRateCard).toBe('function');
    expect(typeof RideRateCardsAdminController.prototype.updateRateCard).toBe('function');
  });
});
