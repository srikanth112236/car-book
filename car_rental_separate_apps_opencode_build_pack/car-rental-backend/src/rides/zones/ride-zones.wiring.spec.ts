import { PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY, PERMISSIONS_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideZonesAdminController } from './ride-zones.admin.controller';
import { RideServiceabilityController } from './ride-serviceability.controller';

describe('rides zone controllers wiring (Phase 1.1)', () => {
  it('wires admin zones controller to the contract path, permission and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideZonesAdminController)).toBe('admin/rides/zones');
    expect(Reflect.getMetadata(PERMISSIONS_KEY, RideZonesAdminController)).toEqual(['rides.zones.manage']);
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideZonesAdminController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(typeof RideZonesAdminController.prototype.listZones).toBe('function');
    expect(typeof RideZonesAdminController.prototype.createZone).toBe('function');
    expect(typeof RideZonesAdminController.prototype.getZone).toBe('function');
    expect(typeof RideZonesAdminController.prototype.updateZone).toBe('function');
  });

  it('wires public serviceability controller as public with rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideServiceabilityController)).toBe('public/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideServiceabilityController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideServiceabilityController.prototype.check)).toBe(true);
    expect(typeof RideServiceabilityController.prototype.check).toBe('function');
  });
});
