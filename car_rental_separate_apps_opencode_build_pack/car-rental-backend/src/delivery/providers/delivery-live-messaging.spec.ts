import 'reflect-metadata';
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { createPublicKey, generateKeyPairSync, verify as cryptoVerify } from 'node:crypto';
import { createDeliveryProviders } from './delivery-provider-config';
import {
  ApnsPushTransport,
  FcmPushTransport,
  LivePushProvider,
  WebPushTransport,
  createApnsProviderToken,
  validateLivePushConfig,
} from './live-push.providers';
import {
  Msg91OtpProvider,
  TwilioOtpProvider,
  validateLiveOtpConfig,
} from './live-otp.providers';
import { buildDeliveryMessagingReadiness } from './messaging-readiness.rules';
import {
  createDeliveryMessagingTransport,
  DevDeliveryMessagingTransport,
  UnavailableDeliveryMessagingTransport,
} from '../notifications/delivery-messaging.transport';
import {
  HttpDeliveryMessagingTransport,
  validateHttpDeliveryMessagingConfig,
} from '../notifications/http-delivery-messaging.transport';

const NOW = new Date('2026-12-20T10:00:00.000Z');

const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const APNS_PRIVATE_PEM = ec.privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
const APNS_PUBLIC_PEM = ec.publicKey.export({ type: 'spki', format: 'pem' }).toString();

const WEBPUSH_ENV = {
  NODE_ENV: 'production',
  DELIVERY_PUSH_PROVIDER: 'webpush',
  WEB_PUSH_VAPID_PUBLIC_KEY: 'vapid-public-key-test',
  WEB_PUSH_VAPID_PRIVATE_KEY: 'vapid-private-key-test',
  WEB_PUSH_VAPID_SUBJECT: 'mailto:ops@example.test',
} as NodeJS.ProcessEnv;
const FCM_ENV = {
  NODE_ENV: 'production',
  DELIVERY_PUSH_PROVIDER: 'fcm',
  DELIVERY_FCM_SERVER_KEY: 'fcm-server-key-test',
} as NodeJS.ProcessEnv;
const APNS_ENV = {
  NODE_ENV: 'production',
  DELIVERY_PUSH_PROVIDER: 'apns',
  DELIVERY_APNS_KEY_ID: 'APNSKEY123',
  DELIVERY_APNS_TEAM_ID: 'TEAM123456',
  DELIVERY_APNS_PRIVATE_KEY: APNS_PRIVATE_PEM,
  DELIVERY_APNS_BUNDLE_ID: 'com.wheelhouse.rider',
} as NodeJS.ProcessEnv;
const MULTI_ENV = {
  ...WEBPUSH_ENV,
  ...FCM_ENV,
  ...APNS_ENV,
  NODE_ENV: 'production',
  DELIVERY_PUSH_PROVIDER: 'multi',
} as NodeJS.ProcessEnv;

const MSG91_ENV = {
  NODE_ENV: 'production',
  DELIVERY_OTP_PROVIDER: 'msg91',
  DELIVERY_OTP_API_KEY: 'msg91-auth-key',
  DELIVERY_OTP_SENDER_ID: 'WHEELH',
  DELIVERY_OTP_DLT_TEMPLATE_ID: 'MSG91_DLT_TEMPLATE_1',
  DELIVERY_OTP_WHATSAPP_TEMPLATE_ID: 'MSG91_WA_TEMPLATE_1',
} as NodeJS.ProcessEnv;
const TWILIO_ENV = {
  NODE_ENV: 'production',
  DELIVERY_OTP_PROVIDER: 'twilio',
  DELIVERY_OTP_API_KEY: 'AC1234567890:twilio-auth-token',
  DELIVERY_OTP_SENDER_ID: '+919876543210',
  DELIVERY_OTP_DLT_TEMPLATE_ID: 'HX1234567890abcdef',
  DELIVERY_OTP_WHATSAPP_TEMPLATE_ID: 'HXwa1234567890abcdef',
} as NodeJS.ProcessEnv;
const MESSAGING_ENV = {
  NODE_ENV: 'production',
  DELIVERY_MESSAGING_PROVIDER: 'http',
  DELIVERY_MESSAGING_BASE_URL: 'https://messaging.example.test/v1',
  DELIVERY_MESSAGING_API_KEY: 'messaging-api-key',
  DELIVERY_MESSAGING_SMS_TEMPLATE_ID: 'DLT_SMS_TEMPLATE_1',
  DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID: 'WA_TEMPLATE_1',
} as NodeJS.ProcessEnv;

function jsonResponse(body: any, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => JSON.stringify(body),
  };
}

describe('live push, OTP and SMS/WhatsApp DLT providers (Chunk 8.4)', () => {
  describe('config validation + resolution', () => {
    it('validates live push selections, placeholders and APNs environment', () => {
      expect(validateLivePushConfig('webpush', WEBPUSH_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLivePushConfig('fcm', FCM_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLivePushConfig('apns', APNS_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLivePushConfig('multi', MULTI_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLivePushConfig('fcm', { NODE_ENV: 'production' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_FCM_SERVER_KEY'],
      });
      expect(validateLivePushConfig('fcm', { ...FCM_ENV, DELIVERY_FCM_SERVER_KEY: 'placeholder' })).toMatchObject({
        ok: false,
        reason: 'PUSH_PLACEHOLDER_CREDENTIALS',
      });
      expect(
        validateLivePushConfig('apns', { ...APNS_ENV, DELIVERY_APNS_ENVIRONMENT: 'sandbox' }),
      ).toMatchObject({ ok: false, reason: 'APNS_SANDBOX_NOT_ALLOWED_IN_PRODUCTION' });
      expect(
        validateLivePushConfig('apns', { ...APNS_ENV, DELIVERY_APNS_BASE_URL: 'http://apns.test' }),
      ).toMatchObject({ ok: false, reason: 'APNS_INSECURE_BASE_URL' });
      expect(validateLivePushConfig('unknown', {})).toMatchObject({ ok: false });
    });

    it('validates OTP and HTTP messaging configs', () => {
      expect(validateLiveOtpConfig('msg91', MSG91_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLiveOtpConfig('twilio', TWILIO_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateLiveOtpConfig('twilio', { ...TWILIO_ENV, DELIVERY_OTP_API_KEY: 'no-colon' })).toMatchObject({
        ok: false,
        reason: 'TWILIO_CREDENTIALS_FORMAT_INVALID',
      });
      expect(validateLiveOtpConfig('msg91', { NODE_ENV: 'production' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_OTP_API_KEY', 'DELIVERY_OTP_SENDER_ID', 'DELIVERY_OTP_DLT_TEMPLATE_ID'],
      });
      expect(validateLiveOtpConfig('msg91', { ...MSG91_ENV, DELIVERY_OTP_API_KEY: 'change-me' })).toMatchObject({
        ok: false,
        reason: 'OTP_PLACEHOLDER_CREDENTIALS',
      });
      expect(validateLiveOtpConfig('bogus', {})).toMatchObject({ ok: false });

      expect(validateHttpDeliveryMessagingConfig(MESSAGING_ENV)).toEqual({ ok: true, missingEnv: [] });
      expect(validateHttpDeliveryMessagingConfig({ NODE_ENV: 'production' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: [
          'DELIVERY_MESSAGING_BASE_URL',
          'DELIVERY_MESSAGING_API_KEY',
          'DELIVERY_MESSAGING_SMS_TEMPLATE_ID',
          'DELIVERY_MESSAGING_WHATSAPP_TEMPLATE_ID',
        ],
      });
      expect(
        validateHttpDeliveryMessagingConfig({ ...MESSAGING_ENV, DELIVERY_MESSAGING_BASE_URL: 'http://msg.test' }),
      ).toMatchObject({ ok: false, reason: 'MESSAGING_INSECURE_BASE_URL_IN_PRODUCTION' });
      expect(
        validateHttpDeliveryMessagingConfig({ ...MESSAGING_ENV, DELIVERY_MESSAGING_API_KEY: 'placeholder' }),
      ).toMatchObject({ ok: false, reason: 'MESSAGING_PLACEHOLDER_CREDENTIALS' });
    });

    it('resolves live push/OTP adapters in production and fails closed on dev/missing/placeholders', () => {
      const dev = createDeliveryProviders({ NODE_ENV: 'test' });
      expect(dev.otp.devMode).toBe(true);
      expect(dev.push.devMode).toBe(true);

      const liveMulti = createDeliveryProviders(MULTI_ENV);
      expect(liveMulti.statuses.find((s) => s.key === 'push')).toMatchObject({
        ready: true,
        mode: 'live',
        providerName: 'live-push',
        live: true,
        devMode: false,
        reason: 'LIVE_ADAPTER',
      });
      expect(liveMulti.push.name).toBe('live-push');
      expect(liveMulti.push.live).toBe(true);

      const liveFcm = createDeliveryProviders(FCM_ENV);
      expect(liveFcm.push.name).toBe('live-push-fcm');
      expect(liveFcm.statuses.find((s) => s.key === 'push')).toMatchObject({ live: true, ready: true });

      const liveOtp = createDeliveryProviders(MSG91_ENV);
      expect(liveOtp.statuses.find((s) => s.key === 'otp')).toMatchObject({
        ready: true,
        mode: 'live',
        providerName: 'msg91',
        live: true,
        devMode: false,
        reason: 'LIVE_ADAPTER',
      });
      expect(liveOtp.otp.name).toBe('msg91');

      const placeholderPush = createDeliveryProviders({
        ...MULTI_ENV,
        DELIVERY_FCM_SERVER_KEY: 'placeholder',
      });
      expect(placeholderPush.statuses.find((s) => s.key === 'push')).toMatchObject({
        ready: false,
        reason: 'PUSH_PLACEHOLDER_CREDENTIALS',
      });
      expect(placeholderPush.push.live).toBe(false);

      const placeholderOtp = createDeliveryProviders({
        ...TWILIO_ENV,
        DELIVERY_OTP_SENDER_ID: 'placeholder',
      });
      expect(placeholderOtp.statuses.find((s) => s.key === 'otp')).toMatchObject({
        ready: false,
        reason: 'OTP_PLACEHOLDER_CREDENTIALS',
      });

      const devProd = createDeliveryProviders({ NODE_ENV: 'production', DELIVERY_PUSH_PROVIDER: 'dev' });
      expect(devProd.statuses.find((s) => s.key === 'push')).toMatchObject({
        ready: false,
        reason: 'DEV_ADAPTER_DISABLED_IN_PRODUCTION',
      });
    });

    it('creates live/dev/unavailable delivery messaging transports by env', () => {
      expect(createDeliveryMessagingTransport({ NODE_ENV: 'test' })).toBeInstanceOf(DevDeliveryMessagingTransport);
      const prodDev = createDeliveryMessagingTransport({ NODE_ENV: 'production' });
      expect(prodDev).toBeInstanceOf(UnavailableDeliveryMessagingTransport);
      expect((prodDev as any).reason).toBe('DEV_ADAPTER_DISABLED_IN_PRODUCTION');

      const live = createDeliveryMessagingTransport(MESSAGING_ENV);
      expect(live).toBeInstanceOf(HttpDeliveryMessagingTransport);
      expect(live.live).toBe(true);
      expect(live.devMode).toBe(false);

      const missing = createDeliveryMessagingTransport({
        NODE_ENV: 'production',
        DELIVERY_MESSAGING_PROVIDER: 'http',
      });
      expect(missing).toBeInstanceOf(UnavailableDeliveryMessagingTransport);
      expect((missing as any).missingEnv).toContain('DELIVERY_MESSAGING_BASE_URL');

      const unknown = createDeliveryMessagingTransport({
        NODE_ENV: 'production',
        DELIVERY_MESSAGING_PROVIDER: 'bogus',
      });
      expect(unknown).toBeInstanceOf(UnavailableDeliveryMessagingTransport);
      expect((unknown as any).reason).toContain('UNSUPPORTED_PROVIDER');
    });
  });

  describe('live push transports', () => {
    it('sends FCM messages, maps invalid registrations and fails closed on HTTP/timeouts/malformed bodies', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({ success: 1, failure: 0, message_id: 'fcm-msg-1' });
      });
      const transport = new FcmPushTransport(FCM_ENV, { fetchImpl });
      const result = await transport.send({
        token: 'device-token-1',
        title: 'New delivery offer',
        body: 'Pickup 2 km away',
        event: 'delivery.offer.received',
        notificationId: 'ntf_1',
        eventSeq: 3,
        priority: 'critical',
        sound: true,
        data: { jobId: 'job_1', deepLink: '/rider/offers/off_1' },
      });
      expect(result).toMatchObject({
        delivered: true,
        transport: 'fcm',
        provider: 'fcm',
        messageId: 'fcm-msg-1',
        devMode: false,
      });
      expect(calls[0].url).toBe('https://fcm.googleapis.com/fcm/send');
      expect(calls[0].init.method).toBe('POST');
      expect(calls[0].init.headers.authorization).toBe('key=fcm-server-key-test');
      const body = JSON.parse(calls[0].init.body);
      expect(body).toMatchObject({
        to: 'device-token-1',
        priority: 'high',
        notification: { title: 'New delivery offer', body: 'Pickup 2 km away', sound: 'default' },
        data: {
          jobId: 'job_1',
          deepLink: '/rider/offers/off_1',
          notificationId: 'ntf_1',
          event: 'delivery.offer.received',
          eventSeq: '3',
          title: 'New delivery offer',
        },
      });

      const invalid = new FcmPushTransport(FCM_ENV, {
        fetchImpl: jest.fn(async () =>
          jsonResponse({ success: 0, failure: 1, results: [{ error: 'NotRegistered' }] }),
        ),
      });
      await expect(
        invalid.send({ token: 'bad', title: 'x', event: 'e', notificationId: 'n' }),
      ).resolves.toMatchObject({ delivered: false, invalidToken: true, transport: 'fcm' });

      const unauthorized = new FcmPushTransport(FCM_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ error: 'InvalidRegistrationOrAuth' }, 401)),
      });
      await expect(
        unauthorized.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PUSH_PROVIDER_UNAVAILABLE',
          provider: 'push:fcm',
          reason: 'HTTP_401:InvalidRegistrationOrAuth',
        }),
      });

      const malformed = new FcmPushTransport(FCM_ENV, {
        fetchImpl: jest.fn(async () => ({ ok: true, status: 200, text: async () => 'not-json' })),
      });
      await expect(
        malformed.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'INVALID_PROVIDER_RESPONSE' }) });

      const timeout = new FcmPushTransport(FCM_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });
    });

    it('sends Web Push with VAPID subscription parsing, payload labels, invalid token pruning and fail-closed errors', async () => {
      const calls: any[] = [];
      const sender = jest.fn(async (subscription, payload, options) => {
        calls.push({ subscription, payload, options });
        return { statusCode: 201 };
      });
      const transport = new WebPushTransport(WEBPUSH_ENV, { webpushSender: sender });
      const token = JSON.stringify({
        endpoint: 'https://push.example.test/sub-1',
        keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      });
      const result = await transport.send({
        token,
        title: 'Offer',
        body: 'New delivery',
        event: 'delivery.offer.received',
        notificationId: 'ntf_1',
        eventSeq: 2,
        priority: 'critical',
        sound: true,
        dataOnly: true,
        ttlSec: 120,
        data: { jobId: 'job_1', deepLink: '/rider/offers/1', expiresAt: '2026-12-20T10:05:00.000Z' },
      });
      expect(result).toMatchObject({ delivered: true, transport: 'webpush', provider: 'webpush', devMode: false });
      expect(result.messageId).toMatch(/^webpush_/);
      expect(calls[0].subscription).toEqual({
        endpoint: 'https://push.example.test/sub-1',
        keys: { p256dh: 'p256dh-key', auth: 'auth-key' },
      });
      expect(JSON.parse(calls[0].payload)).toMatchObject({
        notificationId: 'ntf_1',
        event: 'delivery.offer.received',
        eventSeq: 2,
        title: 'Offer',
        body: 'New delivery',
        deepLink: '/rider/offers/1',
        expiresAt: '2026-12-20T10:05:00.000Z',
        sound: true,
        dataOnly: true,
        data: { jobId: 'job_1' },
      });
      expect(calls[0].options).toEqual({ TTL: 120, urgency: 'high' });

      const invalidToken = await transport.send({
        token: 'not-json',
        title: 'Offer',
        event: 'e',
        notificationId: 'n',
      });
      expect(invalidToken).toMatchObject({ delivered: false, invalidToken: true, transport: 'webpush' });
      expect(sender).toHaveBeenCalledTimes(1);

      const gone = new WebPushTransport(WEBPUSH_ENV, {
        webpushSender: jest.fn(async () => {
          const err: any = new Error('gone');
          err.statusCode = 410;
          throw err;
        }),
      });
      await expect(
        gone.send({ token, title: 'x', event: 'e', notificationId: 'n' }),
      ).resolves.toMatchObject({ delivered: false, invalidToken: true });

      const failing = new WebPushTransport(WEBPUSH_ENV, {
        webpushSender: jest.fn(async () => {
          const err: any = new Error('server');
          err.statusCode = 500;
          throw err;
        }),
      });
      await expect(
        failing.send({ token, title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PUSH_PROVIDER_UNAVAILABLE',
          provider: 'push:webpush',
          reason: 'WEBPUSH_HTTP_500',
        }),
      });

      const unconfigured = new WebPushTransport({ NODE_ENV: 'production' }, { webpushSender: sender });
      expect(unconfigured.live).toBe(false);
      await expect(
        unconfigured.send({ token, title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'MISSING_PROVIDER_CREDENTIALS' }) });
    });

    it('signs APNs ES256 JWT, sends alert/background payloads and maps invalid token/timeout/error responses', async () => {
      const created = createApnsProviderToken(APNS_ENV, NOW.getTime());
      const [headerPart, claimsPart, sigPart] = created.token.split('.');
      expect(JSON.parse(Buffer.from(headerPart, 'base64url').toString())).toEqual({
        alg: 'ES256',
        kid: 'APNSKEY123',
      });
      expect(JSON.parse(Buffer.from(claimsPart, 'base64url').toString())).toEqual({
        iss: 'TEAM123456',
        iat: Math.floor(NOW.getTime() / 1000),
      });
      const valid = cryptoVerify(
        'sha256',
        Buffer.from(`${headerPart}.${claimsPart}`),
        { key: createPublicKey(APNS_PUBLIC_PEM), dsaEncoding: 'ieee-p1363' },
        Buffer.from(sigPart, 'base64url'),
      );
      expect(valid).toBe(true);
      expect(created.expiresAt - created.issuedAt).toBe(3000);

      const requests: any[] = [];
      const transport = new ApnsPushTransport(APNS_ENV, {
        now: () => NOW,
        apnsRequester: jest.fn(async (input) => {
          requests.push(input);
          return { status: 200, body: '', apnsId: 'apns-id-1' };
        }),
      });
      const alert = await transport.send({
        token: 'apns:device-token-1',
        title: 'Offer',
        body: 'Pickup 2 km away',
        event: 'delivery.offer.received',
        notificationId: 'ntf_1',
        eventSeq: 5,
        priority: 'critical',
        sound: true,
        ttlSec: 60,
        data: { jobId: 'job_1', deepLink: '/rider/offers/1' },
      });
      expect(alert).toMatchObject({
        delivered: true,
        transport: 'apns',
        provider: 'apns',
        messageId: 'apns-id-1',
        devMode: false,
      });
      expect(requests[0].host).toBe('https://api.push.apple.com');
      expect(requests[0].path).toBe('/3/device/device-token-1');
      expect(requests[0].headers.authorization).toMatch(/^bearer [^.]+\.[^.]+\.[^.]+$/);
      expect(requests[0].headers['apns-topic']).toBe('com.wheelhouse.rider');
      expect(requests[0].headers['apns-push-type']).toBe('alert');
      expect(requests[0].headers['apns-priority']).toBe('10');
      expect(Number(requests[0].headers['apns-expiration'])).toBeGreaterThan(Math.floor(NOW.getTime() / 1000));
      expect(JSON.parse(requests[0].body)).toMatchObject({
        aps: {
          alert: { title: 'Offer', body: 'Pickup 2 km away' },
          sound: 'default',
          'mutable-content': 1,
          'thread-id': 'delivery.offer.received',
        },
        jobId: 'job_1',
        deepLink: '/rider/offers/1',
        notificationId: 'ntf_1',
        event: 'delivery.offer.received',
        eventSeq: 5,
      });

      const backgroundEnv = { ...APNS_ENV, NODE_ENV: 'test' } as NodeJS.ProcessEnv;
      const backgroundRequests: any[] = [];
      const background = new ApnsPushTransport(backgroundEnv, {
        apnsRequester: jest.fn(async (input) => {
          backgroundRequests.push(input);
          return { status: 200, body: '' };
        }),
      });
      const bg = await background.send({
        token: 'device-bg',
        title: 'Sync',
        event: 'delivery.job.state_changed',
        notificationId: 'ntf_bg',
        dataOnly: true,
        priority: 'normal',
      });
      expect(bg.delivered).toBe(true);
      expect(backgroundRequests[0].host).toBe('https://api.sandbox.push.apple.com');
      expect(backgroundRequests[0].headers['apns-push-type']).toBe('background');
      expect(backgroundRequests[0].headers['apns-priority']).toBe('5');
      const bgPayload = JSON.parse(backgroundRequests[0].body);
      expect(bgPayload.aps).toMatchObject({ 'content-available': 1 });
      expect(bgPayload.aps.alert).toBeUndefined();

      const unregistered = new ApnsPushTransport(APNS_ENV, {
        apnsRequester: jest.fn(async () => ({ status: 410, body: JSON.stringify({ reason: 'Unregistered' }) })),
      });
      await expect(
        unregistered.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).resolves.toMatchObject({ delivered: false, invalidToken: true, transport: 'apns' });

      const failing = new ApnsPushTransport(APNS_ENV, {
        apnsRequester: jest.fn(async () => ({
          status: 503,
          body: JSON.stringify({ reason: 'ServiceUnavailable' }),
        })),
      });
      await expect(
        failing.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PUSH_PROVIDER_UNAVAILABLE',
          provider: 'push:apns',
          reason: 'APNS_503:ServiceUnavailable',
        }),
      });

      const timeout = new ApnsPushTransport(APNS_ENV, {
        apnsRequester: jest.fn(async () => {
          throw new Error('TIMEOUT');
        }),
      });
      await expect(
        timeout.send({ token: 'tok', title: 'x', event: 'e', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });

      expect(() =>
        createApnsProviderToken({ ...APNS_ENV, DELIVERY_APNS_PRIVATE_KEY: 'not-a-private-key' }, NOW.getTime()),
      ).toThrow(ServiceUnavailableException);
    });

    it('routes a multi LivePushProvider by device platform and fails closed for unconfigured transports', async () => {
      const fcmFetch = jest.fn(async () => jsonResponse({ success: 1, message_id: 'fcm_1' }));
      const webpushSender = jest.fn(async () => ({ statusCode: 201 }));
      const apnsRequester = jest.fn(async () => ({ status: 200, body: '', apnsId: 'apns_1' }));
      const provider = new LivePushProvider('multi', MULTI_ENV, {
        fetchImpl: fcmFetch,
        webpushSender,
        apnsRequester,
      });
      expect(provider.live).toBe(true);
      const base = { title: 'Offer', event: 'delivery.offer.received', notificationId: 'ntf_1' };
      const pwa = await provider.send({
        ...base,
        endpoint: JSON.stringify({
          endpoint: 'https://push.example/sub',
          keys: { p256dh: 'p', auth: 'a' },
        }),
        data: { platform: 'pwa' },
      });
      expect(pwa).toMatchObject({ delivered: true, transport: 'webpush', provider: 'webpush', devMode: false });
      const android = await provider.send({
        ...base,
        endpoint: 'fcm-token',
        transport: 'fcm',
        data: { platform: 'android' },
      });
      expect(android).toMatchObject({ delivered: true, transport: 'fcm', provider: 'fcm', messageId: 'fcm_1' });
      const ios = await provider.send({
        ...base,
        endpoint: 'apns-token',
        data: { platform: 'ios' },
      });
      expect(ios).toMatchObject({ delivered: true, transport: 'apns', provider: 'apns', messageId: 'apns_1' });
      expect(webpushSender).toHaveBeenCalledTimes(1);
      expect(fcmFetch).toHaveBeenCalledTimes(1);
      expect(apnsRequester).toHaveBeenCalledTimes(1);

      const single = new LivePushProvider('fcm', FCM_ENV, { fetchImpl: fcmFetch });
      expect(single.name).toBe('live-push-fcm');
      await expect(
        single.send({ ...base, endpoint: JSON.stringify({ endpoint: 'https://push.example/sub', keys: { p256dh: 'p', auth: 'a' } }), data: { platform: 'pwa' } }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'PROVIDER_NOT_CONFIGURED',
          provider: 'push:webpush',
          reason: 'PUSH_TRANSPORT_NOT_CONFIGURED:webpush',
        }),
      });
    });
  });

  describe('live OTP + SMS/WhatsApp messaging providers', () => {
    it('sends MSG91 OTP for SMS/WhatsApp using DLT templates and fails closed on template/HTTP errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({ type: 'success', message: 'ok', request_id: 'req_1' });
      });
      const provider = new Msg91OtpProvider(MSG91_ENV, { fetchImpl });
      const sms = await provider.sendOtp({
        phone: '9876543210',
        code: '4821',
        channel: 'sms',
        purpose: 'rider_login',
      });
      expect(sms).toEqual({
        delivered: true,
        provider: 'msg91',
        channel: 'sms',
        messageId: 'req_1',
        devMode: false,
      });
      expect(calls[0].url).toBe('https://control.msg91.com/api/v5/flow/');
      expect(calls[0].init.headers.authkey).toBe('msg91-auth-key');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        template_id: 'MSG91_DLT_TEMPLATE_1',
        sender: 'WHEELH',
        recipients: [{ mobiles: '919876543210', otp: '4821', purpose: 'rider_login', channel: 'sms' }],
      });

      const wa = await provider.sendOtp({
        phone: '9876543210',
        code: '4821',
        channel: 'whatsapp',
        purpose: 'handover_pickup',
      });
      expect(wa.channel).toBe('whatsapp');
      expect(JSON.parse(calls[1].init.body).template_id).toBe('MSG91_WA_TEMPLATE_1');

      const noWaTemplate = new Msg91OtpProvider({ ...MSG91_ENV, DELIVERY_OTP_WHATSAPP_TEMPLATE_ID: '' }, { fetchImpl });
      await expect(
        noWaTemplate.sendOtp({ phone: '9876543210', code: '4821', channel: 'whatsapp', purpose: 'x' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'OTP_PROVIDER_UNAVAILABLE',
          reason: 'WHATSAPP_TEMPLATE_NOT_CONFIGURED',
        }),
      });
      expect(calls).toHaveLength(2);

      const failing = new Msg91OtpProvider(MSG91_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ error: { code: 'AUTH_FAILED' } }, 502)),
      });
      await expect(
        failing.sendOtp({ phone: '9876543210', code: '4821', channel: 'sms', purpose: 'x' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ reason: 'HTTP_502:AUTH_FAILED' }),
      });

      const malformed = new Msg91OtpProvider(MSG91_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ type: 'success', message: 'ok' })),
      });
      await expect(
        malformed.sendOtp({ phone: '9876543210', code: '4821', channel: 'sms', purpose: 'x' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'INVALID_PROVIDER_RESPONSE' }) });

      await expect(
        provider.sendOtp({ phone: '123', code: '4821', channel: 'sms', purpose: 'x' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('sends Twilio OTP for SMS/WhatsApp with Basic auth, DLT content SID and fails closed on errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({ sid: calls.length === 1 ? 'SM123' : 'SM124', status: 'queued' });
      });
      const provider = new TwilioOtpProvider(TWILIO_ENV, { fetchImpl });
      const sms = await provider.sendOtp({
        phone: '9876543210',
        code: '4821',
        channel: 'sms',
        purpose: 'rider_login',
      });
      expect(sms).toMatchObject({ delivered: true, provider: 'twilio', channel: 'sms', messageId: 'SM123' });
      expect(calls[0].url).toBe('https://api.twilio.com/2010-04-01/Accounts/AC1234567890/Messages.json');
      expect(calls[0].init.headers.authorization).toBe(
        `Basic ${Buffer.from('AC1234567890:twilio-auth-token').toString('base64')}`,
      );
      const smsForm = new URLSearchParams(calls[0].init.body);
      expect(smsForm.get('To')).toBe('+919876543210');
      expect(smsForm.get('From')).toBe('+919876543210');
      expect(smsForm.get('ContentSid')).toBe('HX1234567890abcdef');
      expect(smsForm.get('ContentVariables')).toBe(JSON.stringify({ '1': '4821' }));

      const wa = await provider.sendOtp({
        phone: '9876543210',
        code: '4821',
        channel: 'whatsapp',
        purpose: 'handover_pickup',
      });
      expect(wa).toMatchObject({ channel: 'whatsapp', messageId: 'SM124' });
      const waForm = new URLSearchParams(calls[1].init.body);
      expect(waForm.get('To')).toBe('whatsapp:+919876543210');
      expect(waForm.get('From')).toBe('whatsapp:+919876543210');
      expect(waForm.get('ContentSid')).toBe('HXwa1234567890abcdef');
      expect(waForm.get('ContentVariables')).toBe(JSON.stringify({ '1': '4821' }));

      const messagingService = new TwilioOtpProvider(
        {
          ...TWILIO_ENV,
          DELIVERY_OTP_SENDER_ID: 'MG1234567890abcdef',
          DELIVERY_OTP_DLT_TEMPLATE_ID: 'DLT_NON_CONTENT_TEMPLATE',
        },
        { fetchImpl },
      );
      await messagingService.sendOtp({
        phone: '9876543210',
        code: '4821',
        channel: 'sms',
        purpose: 'rider_login',
      });
      const mgForm = new URLSearchParams(calls[2].init.body);
      expect(mgForm.get('MessagingServiceSid')).toBe('MG1234567890abcdef');
      expect(mgForm.get('From')).toBeNull();
      expect(mgForm.get('Body')).toContain('4821');

      const failed = new TwilioOtpProvider(TWILIO_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ sid: 'SMbad', status: 'failed', code: 21211 })),
      });
      await expect(
        failed.sendOtp({ phone: '9876543210', code: '4821', channel: 'sms', purpose: 'x' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ reason: 'TWILIO_21211' }),
      });

      const timeout = new TwilioOtpProvider(TWILIO_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.sendOtp({ phone: '9876543210', code: '4821', channel: 'sms', purpose: 'x' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });
    });

    it('sends HTTP SMS/WhatsApp fallback messages with DLT templates, invalid recipient mapping and fail-closed errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        return jsonResponse({ delivered: true, messageId: `msg_${calls.length}`, provider: 'sms-gateway' });
      });
      const transport = new HttpDeliveryMessagingTransport(MESSAGING_ENV, { fetchImpl });
      const sms = await transport.send({
        channel: 'sms',
        to: '9876543210',
        title: 'Delivery OTP',
        body: 'Your OTP is 4821',
        notificationId: 'ntf_1',
        eventSeq: 2,
        data: { jobId: 'job_1' },
      });
      expect(sms).toEqual({
        delivered: true,
        provider: 'sms-gateway',
        messageId: 'msg_1',
        devMode: false,
      });
      expect(calls[0].url).toBe('https://messaging.example.test/v1/sms');
      expect(calls[0].init.headers.authorization).toBe('Bearer messaging-api-key');
      expect(calls[0].init.headers['x-idempotency-key']).toBe('ntf_1:sms');
      expect(JSON.parse(calls[0].init.body)).toMatchObject({
        to: '9876543210',
        channel: 'sms',
        notificationId: 'ntf_1',
        eventSeq: 2,
        title: 'Delivery OTP',
        body: 'Your OTP is 4821',
        templateId: 'DLT_SMS_TEMPLATE_1',
        data: { jobId: 'job_1' },
      });

      const wa = await transport.send({
        channel: 'whatsapp',
        to: '9876543210',
        title: 'Delivery OTP',
        notificationId: 'ntf_2',
      });
      expect(wa.delivered).toBe(true);
      expect(calls[1].url).toBe('https://messaging.example.test/v1/whatsapp');
      expect(JSON.parse(calls[1].init.body).templateId).toBe('WA_TEMPLATE_1');

      const invalid = new HttpDeliveryMessagingTransport(MESSAGING_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ error: { code: 'INVALID_RECIPIENT' } }, 400)),
      });
      await expect(
        invalid.send({ channel: 'sms', to: 'bad', title: 'x', notificationId: 'n' }),
      ).resolves.toMatchObject({ delivered: false, invalidToken: true });

      const failed = new HttpDeliveryMessagingTransport(MESSAGING_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ error: { code: 'GATEWAY_DOWN' } }, 502)),
      });
      await expect(
        failed.send({ channel: 'sms', to: '9876543210', title: 'x', notificationId: 'n' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({
          code: 'MESSAGING_PROVIDER_UNAVAILABLE',
          provider: 'sms-whatsapp',
          reason: 'HTTP_502:GATEWAY_DOWN',
        }),
      });

      const malformed = new HttpDeliveryMessagingTransport(MESSAGING_ENV, {
        fetchImpl: jest.fn(async () => jsonResponse({ delivered: true })),
      });
      await expect(
        malformed.send({ channel: 'sms', to: '9876543210', title: 'x', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'INVALID_PROVIDER_RESPONSE' }) });

      const timeout = new HttpDeliveryMessagingTransport(MESSAGING_ENV, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.send({ channel: 'sms', to: '9876543210', title: 'x', notificationId: 'n' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });
    });
  });

  describe('messaging readiness', () => {
    it('reports honest blockers in production and never claims live readiness without credentials/templates/refs', () => {
      const dev = buildDeliveryMessagingReadiness({ env: { NODE_ENV: 'test' }, now: NOW });
      expect(dev).toMatchObject({
        production: false,
        ok: true,
        liveReady: false,
      });
      expect(dev.externalEvidence).toEqual({
        dltTemplateApproval: false,
        pushProviderAccount: false,
        otpDltTemplate: false,
        otpWhatsappTemplate: false,
        messagingTemplates: false,
      });
      expect(dev.warnings.some((line) => line.startsWith('otp_whatsapp_template'))).toBe(true);

      const productionEnv = {
        NODE_ENV: 'production',
        DELIVERY_ENABLED: 'true',
        ...MULTI_ENV,
        ...MSG91_ENV,
        ...MESSAGING_ENV,
        DELIVERY_DLT_TEMPLATE_APPROVAL_REF: 'ops/dlt-template-approval-2026-12',
        DELIVERY_PUSH_PROVIDER_ACCOUNT_REF: 'ops/push-account-2026-12',
      } as NodeJS.ProcessEnv;
      const live = buildDeliveryMessagingReadiness({ env: productionEnv, now: NOW });
      expect(live.blockers).toEqual([]);
      expect(live.ok).toBe(true);
      expect(live.liveReady).toBe(true);
      expect(live.externalEvidence).toEqual({
        dltTemplateApproval: true,
        pushProviderAccount: true,
        otpDltTemplate: true,
        otpWhatsappTemplate: true,
        messagingTemplates: true,
      });

      const missing = buildDeliveryMessagingReadiness({
        env: {
          NODE_ENV: 'production',
          DELIVERY_PUSH_PROVIDER: 'dev',
          DELIVERY_OTP_PROVIDER: 'msg91',
        },
        now: NOW,
      });
      expect(missing.ok).toBe(false);
      expect(missing.liveReady).toBe(false);
      expect(missing.blockers).toEqual(
        expect.arrayContaining([
          expect.stringContaining('delivery_enabled'),
          expect.stringContaining('otp_provider'),
          expect.stringContaining('push_provider'),
          expect.stringContaining('messaging_transport'),
          expect.stringContaining('otp_dlt_template'),
          expect.stringContaining('otp_whatsapp_template'),
          expect.stringContaining('messaging_dlt_templates'),
          expect.stringContaining('dlt_template_approval'),
          expect.stringContaining('push_provider_account'),
        ]),
      );
    });
  });
});
