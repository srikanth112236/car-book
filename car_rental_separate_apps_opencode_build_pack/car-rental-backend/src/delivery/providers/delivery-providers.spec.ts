import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DevRoutingProvider } from './dev-routing.provider';
import { DevOtpProvider } from './dev-otp.provider';
import { DevPaymentProvider, DELIVERY_DEV_WEBHOOK_SECRET_DEFAULT } from './dev-payment.provider';
import { DevPushProvider } from './dev-push.provider';
import {
  createDevPushTransports,
  createUnavailablePushTransports,
} from './push-transports.provider';
import { DevKycProvider } from './dev-kyc.provider';
import { haversineKm, roundKm } from './geo.util';
import {
  checkDeliveryProviderEnv,
  createDeliveryProviders,
  parseBooleanEnv,
  resolveDeliveryFeatureFlags,
} from './delivery-provider-config';
import { DeliveryProvidersService } from './delivery-providers.service';
import { DeliveryProvidersModule } from './delivery-providers.module';
import {
  DELIVERY_GEOCODING_PROVIDER,
  DELIVERY_MASKED_CALL_PROVIDER,
  DELIVERY_ROUTING_PROVIDER,
} from './provider.tokens';

const DELHI = { lat: 28.6139, lng: 77.209 };
const CONNAUGHT = { lat: 28.5355, lng: 77.241 };

describe('delivery providers (Chunk 0.3)', () => {
  describe('geo + dev routing adapter', () => {
    it('computes plausible Haversine straight-line distance and validates coordinates', () => {
      const straight = haversineKm(DELHI, CONNAUGHT);
      expect(straight).toBeGreaterThan(8);
      expect(straight).toBeLessThan(11);
      expect(haversineKm(DELHI, DELHI)).toBe(0);
      expect(() => haversineKm({ lat: 91, lng: 0 }, DELHI)).toThrow(BadRequestException);
    });

    it('returns deterministic, clearly labelled approximate road distance/ETA', async () => {
      const provider = new DevRoutingProvider();
      const a = await provider.route({ origin: DELHI, destination: CONNAUGHT });
      const b = await provider.route({ origin: DELHI, destination: CONNAUGHT });
      expect(a).toEqual(b);
      expect(a.approximate).toBe(true);
      expect(a.source).toBe('dev-haversine');
      expect(a.provider).toBe('dev-haversine');
      expect(provider.devMode).toBe(true);
      expect(provider.live).toBe(false);
      expect(a.distanceKm).toBe(roundKm(haversineKm(DELHI, CONNAUGHT) * 1.25, 2));
      expect(a.durationMin).toBe(Math.max(3, Math.round((a.distanceKm / 22) * 60)));
    });
  });

  describe('dev adapters are deterministic fixtures', () => {
    it('OTP adapter returns stable message id and honours fixture code env', async () => {
      const provider = new DevOtpProvider({ DELIVERY_DEV_OTP_CODE: '654321' });
      const result = await provider.sendOtp({ phone: '9876543210', code: '654321', channel: 'sms', purpose: 'rider_login' });
      const again = await provider.sendOtp({ phone: '9876543210', code: '654321', channel: 'sms', purpose: 'rider_login' });
      expect(result).toEqual(again);
      expect(result.delivered).toBe(true);
      expect(result.devMode).toBe(true);
      expect(result.fixtureCode).toBe('654321');
      expect(new DevOtpProvider({}).fixtureCode()).toBe('123456');
    });

    it('push adapter records sends and reports invalid tokens', async () => {
      const provider = new DevPushProvider();
      const ok = await provider.send({ endpoint: 'https://push/ok', title: 'Offer', event: 'job:offer', notificationId: 'n1' });
      const bad = await provider.send({ endpoint: 'https://push/invalid-token', title: 'Offer', event: 'job:offer', notificationId: 'n2' });
      expect(ok.delivered).toBe(true);
      expect(bad.invalidToken).toBe(true);
      expect(bad.delivered).toBe(false);
      expect(provider.recent()).toHaveLength(1);
    });

    it('exposes Web Push/FCM/APNs dev transport interfaces and routes by platform', async () => {
      const transports = createDevPushTransports();
      expect(Object.keys(transports)).toEqual(['webpush', 'fcm', 'apns']);
      for (const kind of ['webpush', 'fcm', 'apns'] as const) {
        const transport = transports[kind];
        expect(transport.kind).toBe(kind);
        expect(transport.devMode).toBe(true);
        expect(transport.live).toBe(false);
        const ok = await transport.send({
          token: 'tok_ok',
          title: 'Offer',
          event: 'delivery.offer.received',
          notificationId: `n_${kind}`,
          eventSeq: 1,
          dataOnly: true,
          sound: true,
        });
        expect(ok).toMatchObject({ delivered: true, transport: kind, devMode: true });
        expect(ok.provider).toBe(`dev-${kind}`);
        const bad = await transport.send({
          token: 'invalid-token',
          title: 'Offer',
          event: 'delivery.offer.received',
          notificationId: `n_bad_${kind}`,
        });
        expect(bad).toMatchObject({ delivered: false, invalidToken: true, transport: kind });
        expect(transport.recent()).toHaveLength(1);
      }

      const provider = new DevPushProvider();
      const base = { title: 'Offer', event: 'delivery.offer.received', notificationId: 'n_route' };
      expect(provider.transportFor({ ...base, endpoint: 'tok', data: { platform: 'android' } })).toBe('fcm');
      expect(provider.transportFor({ ...base, endpoint: 'tok', data: { platform: 'ios' } })).toBe('apns');
      expect(provider.transportFor({ ...base, endpoint: 'tok', data: { platform: 'pwa' } })).toBe('webpush');
      expect(provider.transportFor({ ...base, endpoint: 'apns:tok' })).toBe('apns');
      const apns = await provider.send({ ...base, endpoint: 'apns:tok', transport: 'apns' });
      expect(apns).toMatchObject({ delivered: true, provider: 'dev-apns', transport: 'apns' });
      expect(provider.recent()[0].transport).toBe('apns');

      const unavailable = createUnavailablePushTransports();
      await expect(
        unavailable.fcm.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({ status: 503 });
    });

    it('payment adapter creates deterministic orders and verifies HMAC webhooks with replay protection', async () => {
      const provider = new DevPaymentProvider({ DELIVERY_DEV_WEBHOOK_SECRET: 'secret-x' });
      const order = await provider.createOrder({ amountPaise: 49900, currency: 'INR', receipt: 'plan_daily', idempotencyKey: 'idem-12345678' });
      const order2 = await provider.createOrder({ amountPaise: 49900, currency: 'INR', receipt: 'plan_daily', idempotencyKey: 'idem-12345678' });
      expect(order).toEqual(order2);
      expect(order.orderId.startsWith('dev_order_')).toBe(true);
      expect(order.devMode).toBe(true);

      const rawBody = JSON.stringify({ id: 'evt_1', type: 'payment.captured' });
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = provider.signWebhook(rawBody, ts);
      const valid = await provider.verifyWebhook({ rawBody, signature, timestamp: ts });
      expect(valid).toEqual({ valid: true, eventId: 'evt_1', type: 'payment.captured' });
      const badSig = await provider.verifyWebhook({ rawBody, signature: 'deadbeef', timestamp: ts });
      expect(badSig).toEqual({ valid: false, reason: 'INVALID_SIGNATURE' });
      const staleTs = String(Math.floor(Date.now() / 1000) - 3600);
      const stale = await provider.verifyWebhook({ rawBody, signature: provider.signWebhook(rawBody, staleTs), timestamp: staleTs });
      expect(stale).toEqual({ valid: false, reason: 'STALE_TIMESTAMP' });
      const missing = await provider.verifyWebhook({ rawBody });
      expect(missing).toEqual({ valid: false, reason: 'MISSING_SIGNATURE_HEADERS' });

      const defaultProvider = new DevPaymentProvider({});
      const defaultSig = defaultProvider.signWebhook(rawBody, ts);
      expect((await defaultProvider.verifyWebhook({ rawBody, signature: defaultSig, timestamp: ts })).valid).toBe(true);
      expect(DELIVERY_DEV_WEBHOOK_SECRET_DEFAULT).toBe('dev-delivery-webhook-secret');
    });

    it('KYC adapter has deterministic fixture outcomes and map adapter is an offline placeholder', async () => {
      const kyc = new DevKycProvider();
      const verified = await kyc.verifyDocument({ riderId: 'r1', documentType: 'aadhaar', documentNumber: '1234-5678-9123' });
      expect(verified.status).toBe('verified');
      expect(verified.devMode).toBe(true);
      const manual = await kyc.verifyDocument({ riderId: 'r1', documentType: 'rc', documentNumber: 'KA01AB1230' });
      expect(manual.status).toBe('manual_review');
      const rejected = await kyc.verifyDocument({ riderId: 'r1', documentType: 'pan', documentNumber: 'FAIL-001' });
      expect(rejected.status).toBe('rejected');

      const selfie = await kyc.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: 'slf_1',
        deviceId: 'dev_1',
      });
      expect(selfie).toMatchObject({ verified: true, status: 'verified', devMode: true });
      const selfieFail = await kyc.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/FAIL.jpg',
        challengeNonce: 'slf_1',
        deviceId: 'dev_1',
      });
      expect(selfieFail).toMatchObject({ verified: false, status: 'rejected' });
      const selfieManual = await kyc.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/MANUAL.jpg',
        challengeNonce: 'slf_1',
        deviceId: 'dev_1',
      });
      expect(selfieManual).toMatchObject({ verified: false, status: 'manual_review', manualReview: true });

      const map = createDeliveryProviders({ NODE_ENV: 'test' }).map;
      expect(map.devMode).toBe(true);
      expect(map.config()).toMatchObject({ provider: 'dev-map', styleUrl: null, offlinePlaceholder: true });
    });
  });

  describe('env resolution, flags and production fail-closed', () => {
    it('parses boolean flags and defaults all flags off (D7 COD off, D2 approximate off)', () => {
      expect(parseBooleanEnv(undefined)).toBe(false);
      expect(parseBooleanEnv('true')).toBe(true);
      expect(parseBooleanEnv('YES')).toBe(true);
      expect(parseBooleanEnv('0', true)).toBe(false);
      expect(resolveDeliveryFeatureFlags({})).toEqual({
        deliveryEnabled: false,
        codEnabled: false,
        approximateDistanceAllowed: false,
      });
      expect(
        resolveDeliveryFeatureFlags({
          DELIVERY_ENABLED: 'true',
          DELIVERY_COD_ENABLED: '1',
          DELIVERY_APPROXIMATE_DISTANCE_ALLOWED: 'true',
        }),
      ).toEqual({ deliveryEnabled: true, codEnabled: true, approximateDistanceAllowed: true });
    });

    it('selects deterministic dev adapters outside production and reports status', () => {
      const bundle = createDeliveryProviders({ NODE_ENV: 'test', DELIVERY_MASKED_CALL_PROVIDER: 'stub' });
      expect(bundle.routing.devMode).toBe(true);
      expect(bundle.otp.devMode).toBe(true);
      expect(bundle.payment.devMode).toBe(true);
      expect(bundle.maskedCall.devMode).toBe(true);
      expect(bundle.statuses.every((s) => s.mode === 'dev' && s.ready && s.devMode && !s.live)).toBe(true);
    });

    it('fails closed in production when credentials are missing (no silent dev fallback)', async () => {
      const bundle = createDeliveryProviders({ NODE_ENV: 'production' });
      expect(bundle.statuses.every((s) => !s.ready && s.mode === 'unavailable')).toBe(true);
      expect(bundle.statuses.find((s) => s.key === 'routing')?.reason).toBe('NOT_CONFIGURED');
      await expect(bundle.routing.route({ origin: DELHI, destination: CONNAUGHT })).rejects.toMatchObject({
        status: 503,
      });
      try {
        await bundle.routing.route({ origin: DELHI, destination: CONNAUGHT });
      } catch (error) {
        const response = (error as ServiceUnavailableException).getResponse() as any;
        expect(response.code).toBe('PROVIDER_NOT_CONFIGURED');
        expect(response.provider).toBe('routing');
        expect(response.missingEnv).toContain('DELIVERY_ROUTING_PROVIDER');
      }
      await expect(bundle.otp.sendOtp({ phone: '9876543210', code: '123456', channel: 'sms', purpose: 'x' })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      await expect(bundle.payment.createOrder({ amountPaise: 100, currency: 'INR', receipt: 'x' })).rejects.toBeInstanceOf(
        ServiceUnavailableException,
      );
      expect(await bundle.payment.verifyWebhook({ rawBody: '{}', signature: 'x', timestamp: '1' })).toMatchObject({ valid: false });
      expect(() => bundle.map.config()).toThrow(ServiceUnavailableException);
    });

    it('rejects dev adapter selection in production', () => {
      const bundle = createDeliveryProviders({ NODE_ENV: 'production', DELIVERY_ROUTING_PROVIDER: 'dev' });
      expect(bundle.routing.devMode).toBe(false);
      expect(bundle.statuses.find((s) => s.key === 'routing')?.reason).toBe('DEV_ADAPTER_DISABLED_IN_PRODUCTION');
    });

    it('reports missing credentials and pending live adapters distinctly', () => {
      const missing = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_ROUTING_PROVIDER: 'osrm',
        DELIVERY_OTP_PROVIDER: 'msg91',
        DELIVERY_OTP_API_KEY: 'k',
      });
      const routing = missing.statuses.find((s) => s.key === 'routing')!;
      expect(routing.ready).toBe(false);
      expect(routing.reason).toBe('MISSING_PROVIDER_CREDENTIALS');
      expect(routing.missingEnv).toEqual(['DELIVERY_OSRM_BASE_URL']);
      const otp = missing.statuses.find((s) => s.key === 'otp')!;
      expect(otp.reason).toBe('MISSING_PROVIDER_CREDENTIALS');
      expect(otp.missingEnv).toEqual(['DELIVERY_OTP_SENDER_ID', 'DELIVERY_OTP_DLT_TEMPLATE_ID']);

      const productionTestKey = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_test_key',
        RAZORPAY_KEY_SECRET: 'test-secret',
        RAZORPAY_WEBHOOK_SECRET: 'test-whsec',
      });
      const rejectedPayment = productionTestKey.statuses.find((s) => s.key === 'payment')!;
      expect(rejectedPayment.ready).toBe(false);
      expect(rejectedPayment.reason).toBe('RAZORPAY_LIVE_KEY_REQUIRED_IN_PRODUCTION');
      expect(rejectedPayment.missingEnv).toEqual([]);
      expect(productionTestKey.payment.live).toBe(false);

      const invalidKey = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'bad_key',
        RAZORPAY_KEY_SECRET: 'secret',
        RAZORPAY_WEBHOOK_SECRET: 'whsec',
      });
      expect(invalidKey.statuses.find((s) => s.key === 'payment')?.reason).toBe('RAZORPAY_INVALID_KEY_ID');

      const productionLive = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_live_test_key',
        RAZORPAY_KEY_SECRET: 'live-secret',
        RAZORPAY_WEBHOOK_SECRET: 'live-whsec',
      });
      const payment = productionLive.statuses.find((s) => s.key === 'payment')!;
      expect(payment).toMatchObject({
        ready: true,
        mode: 'live',
        providerName: 'razorpay',
        live: true,
        devMode: false,
        reason: 'LIVE_ADAPTER',
      });
      expect(productionLive.payment.name).toBe('razorpay');
      expect(productionLive.payment.live).toBe(true);
      expect(typeof productionLive.payment.createRefund).toBe('function');

      const sandbox = createDeliveryProviders({
        NODE_ENV: 'test',
        DELIVERY_PAYMENT_PROVIDER: 'razorpay',
        RAZORPAY_KEY_ID: 'rzp_test_key',
        RAZORPAY_KEY_SECRET: 'test-secret',
        RAZORPAY_WEBHOOK_SECRET: 'test-whsec',
      });
      expect(sandbox.statuses.find((s) => s.key === 'payment')).toMatchObject({
        ready: true,
        mode: 'live',
        live: false,
        devMode: false,
      });
      expect(sandbox.payment.name).toBe('razorpay');
      expect(sandbox.payment.live).toBe(false);
    });

    it('fails closed in production for missing push credentials and wires live APNs when configured', async () => {
      const missing = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_PUSH_PROVIDER: 'apns',
      });
      const push = missing.statuses.find((s) => s.key === 'push')!;
      expect(push.ready).toBe(false);
      expect(push.reason).toBe('MISSING_PROVIDER_CREDENTIALS');
      expect(push.missingEnv).toEqual([
        'DELIVERY_APNS_KEY_ID',
        'DELIVERY_APNS_TEAM_ID',
        'DELIVERY_APNS_PRIVATE_KEY',
        'DELIVERY_APNS_BUNDLE_ID',
      ]);
      await expect(
        missing.push.send({ endpoint: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);

      const configured = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_PUSH_PROVIDER: 'apns',
        DELIVERY_APNS_KEY_ID: 'key',
        DELIVERY_APNS_TEAM_ID: 'team',
        DELIVERY_APNS_PRIVATE_KEY: 'private',
        DELIVERY_APNS_BUNDLE_ID: 'bundle',
      });
      expect(configured.statuses.find((s) => s.key === 'push')).toMatchObject({
        ready: true,
        mode: 'live',
        providerName: 'live-push-apns',
        live: true,
        devMode: false,
        reason: 'LIVE_ADAPTER',
      });
      expect(configured.push.name).toBe('live-push-apns');
      expect(configured.push.live).toBe(true);
    });

    it('allows the manual KYC fallback in production without auto-approval', async () => {
      const bundle = createDeliveryProviders({ NODE_ENV: 'production', DELIVERY_KYC_PROVIDER: 'manual' });
      const kyc = bundle.statuses.find((s) => s.key === 'kyc')!;
      expect(kyc.ready).toBe(true);
      expect(kyc.mode).toBe('manual');
      expect(kyc.devMode).toBe(false);
      const result = await bundle.kyc.verifyDocument({ riderId: 'r1', documentType: 'pan', documentNumber: 'ABCDE1234F' });
      expect(result.status).toBe('manual_review');
      expect(result.devMode).toBe(false);
      expect(result.manualReview).toBe(true);
      const selfie = await bundle.kyc.verifySelfie({
        riderId: 'r1',
        selfieReference: 's3://selfie/good.jpg',
        challengeNonce: 'slf_1',
        deviceId: 'dev_1',
      });
      expect(selfie).toMatchObject({
        verified: false,
        status: 'manual_review',
        devMode: false,
        manualReview: true,
      });
    });

    it('resolves the live HTTP KYC provider only with complete valid credentials and HTTPS in production', async () => {
      const production = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_KYC_PROVIDER: 'provider',
        DELIVERY_KYC_API_KEY: 'kyc-key',
        DELIVERY_KYC_BASE_URL: 'https://kyc.example.test',
        DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-whsec',
      });
      const liveKyc = production.statuses.find((s) => s.key === 'kyc')!;
      expect(liveKyc).toMatchObject({
        ready: true,
        mode: 'live',
        providerName: 'kyc-provider',
        live: true,
        devMode: false,
        reason: 'LIVE_ADAPTER',
      });
      expect(production.kyc.name).toBe('kyc-provider');
      expect(production.kyc.live).toBe(true);

      const missingWebhook = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_KYC_PROVIDER: 'provider',
        DELIVERY_KYC_API_KEY: 'kyc-key',
        DELIVERY_KYC_BASE_URL: 'https://kyc.example.test',
      });
      expect(missingWebhook.statuses.find((s) => s.key === 'kyc')).toMatchObject({
        ready: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_KYC_WEBHOOK_SECRET'],
      });

      const insecure = createDeliveryProviders({
        NODE_ENV: 'production',
        DELIVERY_KYC_PROVIDER: 'provider',
        DELIVERY_KYC_API_KEY: 'kyc-key',
        DELIVERY_KYC_BASE_URL: 'http://kyc.example.test',
        DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-whsec',
      });
      expect(insecure.statuses.find((s) => s.key === 'kyc')).toMatchObject({
        ready: false,
        reason: 'KYC_INSECURE_BASE_URL_IN_PRODUCTION',
      });

      const sandbox = createDeliveryProviders({
        NODE_ENV: 'test',
        DELIVERY_KYC_PROVIDER: 'provider',
        DELIVERY_KYC_API_KEY: 'kyc-key',
        DELIVERY_KYC_BASE_URL: 'http://localhost:4010/kyc',
        DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-whsec',
      });
      expect(sandbox.statuses.find((s) => s.key === 'kyc')).toMatchObject({
        ready: true,
        mode: 'live',
        devMode: false,
      });
    });

    it('env checklist fails closed in production and warns outside production', () => {
      const prod = checkDeliveryProviderEnv({ NODE_ENV: 'production' });
      expect(prod.ok).toBe(false);
      expect(prod.problems.some((p) => p.includes('DELIVERY_ENABLED'))).toBe(true);
      expect(prod.problems.some((p) => p.includes('routing'))).toBe(true);

      const dev = checkDeliveryProviderEnv({ NODE_ENV: 'test' });
      expect(dev.ok).toBe(true);
      expect(dev.warnings.some((w) => w.includes('dev adapter'))).toBe(true);
    });
  });

  describe('Nest module + service gating', () => {
    it('compiles the providers module and exposes provider tokens', async () => {
      const moduleRef = await Test.createTestingModule({ imports: [DeliveryProvidersModule] }).compile();
      const service = moduleRef.get(DeliveryProvidersService);
      expect(service).toBeDefined();
      expect(moduleRef.get(DELIVERY_ROUTING_PROVIDER)).toBe(service.routing);
      expect(moduleRef.get(DELIVERY_GEOCODING_PROVIDER)).toBe(service.geocoding);
      expect(moduleRef.get(DELIVERY_MASKED_CALL_PROVIDER)).toBe(service.maskedCall);
      expect(service.getStatus()).toHaveLength(8);
    });

    it('assertDeliveryEnabled throws DELIVERY_DISABLED unless DELIVERY_ENABLED=true', () => {
      const previous = process.env.DELIVERY_ENABLED;
      delete process.env.DELIVERY_ENABLED;
      try {
        const service = new DeliveryProvidersService();
        expect(service.isDeliveryEnabled()).toBe(false);
        try {
          service.assertDeliveryEnabled();
          throw new Error('expected throw');
        } catch (error) {
          expect(error).toBeInstanceOf(ServiceUnavailableException);
          expect((error as ServiceUnavailableException).getResponse()).toMatchObject({ code: 'DELIVERY_DISABLED' });
        }
      } finally {
        if (previous === undefined) delete process.env.DELIVERY_ENABLED;
        else process.env.DELIVERY_ENABLED = previous;
      }
    });
  });
});
