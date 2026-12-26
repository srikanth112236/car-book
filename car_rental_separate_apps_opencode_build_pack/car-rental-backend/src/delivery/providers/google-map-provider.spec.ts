import { createLiveMapProvider, validateLiveMapConfig } from './live-map.providers';
import { createDeliveryProviders } from './delivery-provider-config';

describe('Google Maps provider option', () => {
  it('validates Google Maps key requirement and returns Google attribution config', () => {
    expect(validateLiveMapConfig('google', {})).toMatchObject({ ok: false });
    expect(
      validateLiveMapConfig('google', { DELIVERY_ROUTING_API_KEY: 'AIza-placeholder' }),
    ).toMatchObject({ ok: false });
    const env = {
      DELIVERY_MAP_PROVIDER: 'google',
      DELIVERY_ROUTING_API_KEY: 'AIzaSyTestMapsKey1234567890',
    };
    expect(validateLiveMapConfig('google', env)).toEqual({ ok: true, missingEnv: [] });
    const provider = createLiveMapProvider('google', env);
    expect(provider.config()).toMatchObject({
      provider: 'google',
      attribution: 'Google Maps',
      styleUrl: null,
      devMode: false,
    });
  });

  it('resolves google as a live provider only with a key and fails closed in production without it', () => {
    const live = createDeliveryProviders({
      NODE_ENV: 'production',
      DELIVERY_MAP_PROVIDER: 'google',
      DELIVERY_ROUTING_API_KEY: 'AIzaSyTestMapsKey1234567890',
    });
    expect(live.statuses.find((s) => s.key === 'map')).toMatchObject({
      selected: 'google',
      mode: 'live',
      ready: true,
      live: true,
    });
    const missing = createDeliveryProviders({
      NODE_ENV: 'production',
      DELIVERY_MAP_PROVIDER: 'google',
    });
    expect(missing.statuses.find((s) => s.key === 'map')).toMatchObject({
      selected: 'google',
      mode: 'unavailable',
      ready: false,
      reason: 'MISSING_PROVIDER_CREDENTIALS',
    });
  });
});
