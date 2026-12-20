import { PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideCustomerController } from './ride-customer.controller';
import { RideRiderController } from './ride-rider.controller';
import { RideLifecycleModule } from './ride-lifecycle.module';
import { RideCustomerBearerGuard } from '../security/ride-customer-auth';
import { RideRiderBearerGuard } from '../security/ride-rider-auth';

describe('rides lifecycle controllers/module wiring (Phase 2.3)', () => {
  it('wires customer portal controller to contract path, public + customer bearer guard and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideCustomerController)).toBe('portal/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideCustomerController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideCustomerController)).toBe(true);
    const guards = Reflect.getMetadata('__guards__', RideCustomerController);
    expect(guards).toEqual([expect.any(Function), RideCustomerBearerGuard]);
    expect(typeof RideCustomerController.prototype.create).toBe('function');
    expect(typeof RideCustomerController.prototype.list).toBe('function');
    expect(typeof RideCustomerController.prototype.get).toBe('function');
    expect(typeof RideCustomerController.prototype.cancel).toBe('function');
  });

  it('wires rider ride-mode controller to contract path, public + rider bearer guard and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideRiderController)).toBe('rider/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideRiderController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideRiderController)).toBe(true);
    const guards = Reflect.getMetadata('__guards__', RideRiderController);
    expect(guards).toEqual([expect.any(Function), RideRiderBearerGuard]);
    expect(typeof RideRiderController.prototype.listOffers).toBe('function');
    expect(typeof RideRiderController.prototype.accept).toBe('function');
    expect(typeof RideRiderController.prototype.decline).toBe('function');
    expect(typeof RideRiderController.prototype.active).toBe('function');
    expect(typeof RideRiderController.prototype.cancel).toBe('function');
  });

  it('registers the lifecycle module', () => {
    expect(RideLifecycleModule).toBeDefined();
  });
});
