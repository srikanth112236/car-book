import { PATH_METADATA } from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { RIDES_FEATURE_FLAGS } from '../contracts/ride-domain';
import { RIDE_FEATURE_FLAG_KEY } from '../security/rides-feature-flags';
import { RideQuoteController } from './ride-quote.controller';

describe('rides quote controller wiring (Phase 1.4)', () => {
  it('wires public quote controller to path, public access and rides flag', () => {
    expect(Reflect.getMetadata(PATH_METADATA, RideQuoteController)).toBe('public/rides');
    expect(Reflect.getMetadata(RIDE_FEATURE_FLAG_KEY, RideQuoteController)).toBe(RIDES_FEATURE_FLAGS.ridesEnabled);
    expect(Reflect.getMetadata(IS_PUBLIC_KEY, RideQuoteController.prototype.createQuote)).toBe(true);
    expect(typeof RideQuoteController.prototype.createQuote).toBe('function');
  });
});
