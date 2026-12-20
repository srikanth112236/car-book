import 'reflect-metadata';
import {
  BadRequestException,
  RequestMethod,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import {
  HTTP_CODE_METADATA,
  METHOD_METADATA,
  PATH_METADATA,
} from '@nestjs/common/constants';
import { IS_PUBLIC_KEY } from '../../common/decorators/auth.decorators';
import { DevKycProvider } from '../providers/dev-kyc.provider';
import { HttpKycProvider, validateHttpKycConfig } from '../providers/http-kyc.provider';
import { ManualKycProvider } from '../providers/manual-kyc.provider';
import { DeliveryKycController } from './delivery-kyc.controller';
import { DeliveryKycService } from './delivery-kyc.service';
import { buildDeliveryKycReadiness } from './kyc-readiness.rules';
import {
  buildKycDocumentVerificationUpdate,
  isKycManualReviewSlaBreached,
  normalizeKycWebhookPayload,
  resolveKycManualReviewSlaHours,
  resolveKycRecheckBatchSize,
  resolveKycRecheckIntervalDays,
  resolveKycRecheckWindowDays,
} from './kyc.rules';

const NOW = new Date('2026-12-20T10:00:00.000Z');
const FUTURE = new Date('2027-06-01T00:00:00.000Z');
const ENV = {
  NODE_ENV: 'test',
  DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS: '24',
  DELIVERY_KYC_RECHECK_INTERVAL_DAYS: '30',
  DELIVERY_KYC_RECHECK_WINDOW_DAYS: '7',
  DELIVERY_KYC_RECHECK_BATCH_SIZE: '50',
  DELIVERY_DEV_KYC_WEBHOOK_SECRET: 'dev-kyc-whsec',
} as NodeJS.ProcessEnv;

function clone<T>(value: T): T {
  if (value instanceof Date) return new Date(value.getTime()) as any;
  if (Array.isArray(value)) return value.map((item) => clone(item)) as any;
  if (value && typeof value === 'object') {
    const out: Record<string, any> = {};
    for (const [key, item] of Object.entries(value as Record<string, any>)) out[key] = clone(item);
    return out as T;
  }
  return value;
}

function comparable(value: any): any {
  return value instanceof Date ? value.getTime() : value;
}

function matchesCondition(actual: any, expected: any): boolean {
  if (expected && typeof expected === 'object' && !(expected instanceof Date) && !Array.isArray(expected)) {
    if ('$in' in expected) {
      if (!expected.$in.map((entry: any) => String(entry)).includes(String(actual))) return false;
    }
    if ('$ne' in expected) {
      const target = expected.$ne;
      if (Array.isArray(actual)) {
        if (actual.map(String).includes(String(target))) return false;
      } else if (comparable(actual) === comparable(target)) {
        return false;
      }
    }
    if ('$exists' in expected) {
      const exists = actual !== undefined && actual !== null;
      if (exists !== Boolean(expected.$exists)) return false;
    }
    if ('$lte' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$lte instanceof Date ? expected.$lte.getTime() : new Date(expected.$lte).getTime();
      if (!(a <= b)) return false;
    }
    if ('$gte' in expected) {
      const a = actual instanceof Date ? actual.getTime() : new Date(actual).getTime();
      const b = expected.$gte instanceof Date ? expected.$gte.getTime() : new Date(expected.$gte).getTime();
      if (!(a >= b)) return false;
    }
    return true;
  }
  if (expected === null) return actual === null || actual === undefined;
  return comparable(actual) === comparable(expected);
}

function matches(doc: any, filter: Record<string, any>): boolean {
  for (const [key, expected] of Object.entries(filter || {})) {
    if (key === '$or') {
      if (!(expected as any[]).some((clause) => matches(doc, clause))) return false;
      continue;
    }
    if (!matchesCondition(doc?.[key], expected)) return false;
  }
  return true;
}

function applyUpdate(doc: any, update: Record<string, any>): void {
  for (const [key, value] of Object.entries(update.$set || {})) doc[key] = clone(value);
  for (const key of Object.keys(update.$unset || {})) delete doc[key];
  for (const [key, value] of Object.entries(update.$push || {})) {
    const current = Array.isArray(doc[key]) ? [...doc[key]] : [];
    if (value && typeof value === 'object' && '$each' in value) {
      const pushSpec = value as { $each?: any[]; $slice?: number };
      const additions = Array.isArray(pushSpec.$each) ? pushSpec.$each : [];
      for (const entry of additions) {
        if (!current.map(String).includes(String(entry))) current.push(clone(entry));
      }
      const slice = Number(pushSpec.$slice);
      doc[key] = Number.isFinite(slice) && slice < 0 ? current.slice(slice) : current;
    } else {
      current.push(clone(value));
      doc[key] = current;
    }
  }
}

class FakeKycModel {
  docs: any[] = [];
  private seq = 0;

  constructor(seed: any[] = []) {
    this.docs = seed.map((row) => ({ _id: row._id || `doc_${++this.seq}`, ...clone(row) }));
  }

  find(filter: Record<string, any> = {}) {
    let rows = this.docs.filter((doc) => matches(doc, filter));
    const query: any = {
      limit(count: number) {
        rows = rows.slice(0, Math.max(0, Number(count) || 0));
        return query;
      },
      lean: async () => rows.map(clone),
    };
    return query;
  }

  findOne(filter: Record<string, any>) {
    const row = this.docs.find((doc) => matches(doc, filter));
    return { lean: async () => (row ? clone(row) : null) };
  }

  findOneAndUpdate(filter: Record<string, any>, update: Record<string, any>) {
    const row = this.docs.find((doc) => matches(doc, filter));
    const promise: any = Promise.resolve(row ? clone(row) : null);
    const query: any = {
      lean: async () => {
        if (!row) return null;
        applyUpdate(row, update);
        return clone(row);
      },
      then: promise.then.bind(promise),
    };
    return query;
  }

  async updateOne(filter: Record<string, any>, update: Record<string, any>) {
    let matchedCount = 0;
    for (const row of this.docs) {
      if (!matches(row, filter)) continue;
      matchedCount += 1;
      applyUpdate(row, update);
    }
    return { matchedCount, modifiedCount: matchedCount };
  }
}

function makeHarness(options: {
  documents?: any[];
  kyc?: any;
  profiles?: any;
  audit?: any;
} = {}) {
  const documents = new FakeKycModel(
    options.documents ?? [
      {
        documentId: 'doc_1',
        companyId: 'comp_a',
        riderId: 'rider_1',
        type: 'pan',
        status: 'pending',
        fileReference: 's3://rider-docs/pan.jpg',
        manualReview: true,
        manualReviewDueAt: new Date(NOW.getTime() + 24 * 3_600_000),
        processedWebhookEvents: [],
        uploadedAt: new Date(NOW.getTime() - 3_600_000),
      },
    ],
  );
  const kyc = options.kyc ?? new DevKycProvider(ENV);
  const providers: any = { kyc };
  const profiles =
    options.profiles ?? { refreshReadinessSnapshot: jest.fn(async () => undefined) };
  const audit = options.audit ?? { write: jest.fn(async () => undefined) };
  const service = new DeliveryKycService(documents as any, providers, profiles as any, audit as any);
  return { documents, kyc, providers, profiles, audit, service };
}

function signedKycWebhook(h: ReturnType<typeof makeHarness>, payload: Record<string, any>) {
  const raw = JSON.stringify(payload);
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = (h.kyc as DevKycProvider).signWebhook(raw, ts);
  return { rawBody: raw, signature, timestamp: ts };
}

describe('delivery KYC provider + webhook/recheck/SLA (Chunk 8.2)', () => {
  describe('HTTP KYC provider adapter', () => {
    const env = {
      NODE_ENV: 'test',
      DELIVERY_KYC_API_KEY: 'kyc-api-key-123',
      DELIVERY_KYC_BASE_URL: 'https://kyc.example.test/api/',
      DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-whsec-123',
    } as NodeJS.ProcessEnv;

    it('validates config, production HTTPS requirement and placeholders', () => {
      expect(validateHttpKycConfig(env)).toEqual({ ok: true, missingEnv: [] });
      expect(validateHttpKycConfig({ ...env, NODE_ENV: 'production' })).toEqual({
        ok: true,
        missingEnv: [],
      });
      expect(validateHttpKycConfig({ ...env, NODE_ENV: 'production', DELIVERY_KYC_BASE_URL: 'http://kyc.test' })).toEqual({
        ok: false,
        missingEnv: [],
        reason: 'KYC_INSECURE_BASE_URL_IN_PRODUCTION',
      });
      expect(validateHttpKycConfig({ ...env, DELIVERY_KYC_BASE_URL: 'ftp://bad' })).toMatchObject({
        ok: false,
        reason: 'KYC_INVALID_BASE_URL',
      });
      expect(validateHttpKycConfig({ ...env, DELIVERY_KYC_WEBHOOK_SECRET: '' })).toMatchObject({
        ok: false,
        reason: 'MISSING_PROVIDER_CREDENTIALS',
        missingEnv: ['DELIVERY_KYC_WEBHOOK_SECRET'],
      });
      expect(validateHttpKycConfig({ ...env, DELIVERY_KYC_API_KEY: 'change-me' })).toMatchObject({
        ok: false,
        reason: 'KYC_PLACEHOLDER_CREDENTIALS',
      });
    });

    it('verifies documents/selfies over HTTP with strict response validation and fail-closed errors', async () => {
      const calls: Array<{ url: string; init: any }> = [];
      const fetchImpl = jest.fn(async (url: string, init: any) => {
        calls.push({ url, init });
        const body = JSON.parse(init.body);
        if (url.endsWith('/verify/document')) {
          if (body.documentNumber === 'REJECT1') {
            return {
              ok: true,
              status: 200,
              text: async () =>
                JSON.stringify({ status: 'rejected', provider: 'vendor-kyc', reasonCode: 'DOC_MISMATCH' }),
            };
          }
          return {
            ok: true,
            status: 200,
            text: async () =>
              JSON.stringify({
                status: 'verified',
                provider: 'vendor-kyc',
                reasonCode: 'OK',
                providerReference: 'vendor_ref_1',
              }),
          };
        }
        return {
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 'manual_review', verified: false, reasonCode: 'LOW_QUALITY' }),
        };
      });
      const provider = new HttpKycProvider(env, { fetchImpl });
      expect(provider.name).toBe('kyc-provider');
      expect(provider.live).toBe(true);
      expect(provider.devMode).toBe(false);

      const verified = await provider.verifyDocument({
        riderId: 'rider_1',
        documentType: 'pan',
        documentNumber: 'ABCDE1234F',
        documentRef: 's3://rider-docs/pan.jpg',
      });
      expect(verified).toMatchObject({
        status: 'verified',
        provider: 'vendor-kyc',
        reasonCode: 'OK',
        providerReference: 'vendor_ref_1',
        devMode: false,
      });
      expect(calls[0].url).toBe('https://kyc.example.test/api/verify/document');
      expect(calls[0].init.headers.authorization).toBe('Bearer kyc-api-key-123');
      expect(calls[0].init.headers['x-idempotency-key']).toMatch(/^kyc_[a-f0-9]{24}$/);
      expect(JSON.parse(calls[0].init.body)).toEqual({
        riderId: 'rider_1',
        documentType: 'pan',
        documentNumber: 'ABCDE1234F',
        documentRef: 's3://rider-docs/pan.jpg',
      });

      const recheck = await provider.verifyDocument({
        riderId: 'rider_1',
        documentType: 'pan',
        documentNumber: '',
        documentRef: 's3://rider-docs/pan.jpg',
        providerReference: 'vendor_ref_1',
      });
      expect(recheck.status).toBe('verified');
      expect(JSON.parse(calls[1].init.body)).toEqual({
        riderId: 'rider_1',
        documentType: 'pan',
        documentRef: 's3://rider-docs/pan.jpg',
        providerReference: 'vendor_ref_1',
      });

      const rejected = await provider.verifyDocument({
        riderId: 'rider_1',
        documentType: 'rc',
        documentNumber: 'REJECT1',
      });
      expect(rejected).toMatchObject({ status: 'rejected', reasonCode: 'DOC_MISMATCH' });

      const selfie = await provider.verifySelfie({
        riderId: 'rider_1',
        selfieReference: 's3://selfie/1.jpg',
        challengeNonce: 'nonce_1',
      });
      expect(selfie).toMatchObject({
        verified: false,
        status: 'manual_review',
        manualReview: true,
        reasonCode: 'LOW_QUALITY',
        devMode: false,
      });
      expect(calls[3].url).toBe('https://kyc.example.test/api/verify/selfie');

      const invalidResponse = new HttpKycProvider(env, {
        fetchImpl: jest.fn(async () => ({
          ok: true,
          status: 200,
          text: async () => JSON.stringify({ status: 'maybe' }),
        })),
      });
      await expect(
        invalidResponse.verifyDocument({ riderId: 'rider_1', documentType: 'pan', documentNumber: 'ABC' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'KYC_PROVIDER_UNAVAILABLE', reason: 'INVALID_PROVIDER_RESPONSE' }),
      });

      const httpError = new HttpKycProvider(env, {
        fetchImpl: jest.fn(async () => ({
          ok: false,
          status: 502,
          text: async () => JSON.stringify({ error: { code: 'UPSTREAM_DOWN' } }),
        })),
      });
      await expect(
        httpError.verifyDocument({ riderId: 'rider_1', documentType: 'pan', documentNumber: 'ABC' }),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ reason: 'HTTP_502:UPSTREAM_DOWN' }),
      });

      const timeout = new HttpKycProvider(env, {
        fetchImpl: jest.fn(async () => {
          const err: any = new Error('aborted');
          err.name = 'AbortError';
          throw err;
        }),
      });
      await expect(
        timeout.verifyDocument({ riderId: 'rider_1', documentType: 'pan', documentNumber: 'ABC' }),
      ).rejects.toMatchObject({ response: expect.objectContaining({ reason: 'TIMEOUT' }) });
      await expect(
        timeout.verifyDocument({ riderId: 'rider_1', documentType: 'pan', documentNumber: '' }),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('verifies timestamped KYC webhooks and fails closed on bad signatures/stale timestamps', async () => {
      const provider = new HttpKycProvider(env);
      const rawBody = JSON.stringify({
        id: 'evt_kyc_1',
        type: 'kyc.document.verified',
        companyId: 'comp_a',
        riderId: 'rider_1',
        documentId: 'doc_1',
      });
      const ts = String(Math.floor(Date.now() / 1000));
      const signature = provider.signWebhook(rawBody, ts);
      expect(await provider.verifyWebhook({ rawBody, signature, timestamp: ts })).toEqual({
        valid: true,
        eventId: 'evt_kyc_1',
        type: 'kyc.document.verified',
      });
      expect(await provider.verifyWebhook({ rawBody: `${rawBody} `, signature, timestamp: ts })).toEqual({
        valid: false,
        reason: 'INVALID_SIGNATURE',
      });
      expect(await provider.verifyWebhook({ rawBody, timestamp: ts })).toEqual({
        valid: false,
        reason: 'MISSING_SIGNATURE_HEADERS',
      });
      const stale = String(Math.floor(Date.now() / 1000) - 3600);
      expect(
        await provider.verifyWebhook({ rawBody, signature: provider.signWebhook(rawBody, stale), timestamp: stale }),
      ).toEqual({ valid: false, reason: 'STALE_TIMESTAMP' });

      const prodTestProvider = new HttpKycProvider(
        { ...env, NODE_ENV: 'production', DELIVERY_KYC_WEBHOOK_SECRET: 'change-me' },
        { fetchImpl: jest.fn() },
      );
      expect(prodTestProvider.live).toBe(false);
      await expect(
        prodTestProvider.verifyDocument({ riderId: 'rider_1', documentType: 'pan', documentNumber: 'ABC' }),
      ).rejects.toMatchObject({
        status: 503,
        response: expect.objectContaining({ code: 'PROVIDER_NOT_CONFIGURED' }),
      });

      const dev = new DevKycProvider(ENV);
      const devRaw = JSON.stringify({ id: 'evt_dev_1', type: 'kyc.document.verified' });
      const devTs = String(Math.floor(Date.now() / 1000));
      const devSig = dev.signWebhook(devRaw, devTs);
      expect(await dev.verifyWebhook({ rawBody: devRaw, signature: devSig, timestamp: devTs })).toEqual({
        valid: true,
        eventId: 'evt_dev_1',
        type: 'kyc.document.verified',
      });
      const manual = new ManualKycProvider();
      expect(await manual.verifyWebhook({ rawBody: '{}' })).toEqual({
        valid: false,
        reason: 'PROVIDER_NOT_CONFIGURED:MANUAL_KYC_REVIEW_ONLY',
      });
    });
  });

  describe('KYC pure rules', () => {
    it('resolves SLA/recheck policy env defaults and clamps', () => {
      expect(resolveKycManualReviewSlaHours({})).toBe(24);
      expect(resolveKycManualReviewSlaHours({ DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS: '0' })).toBe(1);
      expect(resolveKycManualReviewSlaHours({ DELIVERY_KYC_MANUAL_REVIEW_SLA_HOURS: '9999' })).toBe(168);
      expect(resolveKycRecheckIntervalDays({})).toBe(30);
      expect(resolveKycRecheckIntervalDays({ DELIVERY_KYC_RECHECK_INTERVAL_DAYS: '0' })).toBe(1);
      expect(resolveKycRecheckIntervalDays({ DELIVERY_KYC_RECHECK_INTERVAL_DAYS: '9999' })).toBe(365);
      expect(resolveKycRecheckWindowDays({})).toBe(7);
      expect(resolveKycRecheckWindowDays({ DELIVERY_KYC_RECHECK_WINDOW_DAYS: '999' })).toBe(60);
      expect(resolveKycRecheckBatchSize({})).toBe(50);
      expect(resolveKycRecheckBatchSize({ DELIVERY_KYC_RECHECK_BATCH_SIZE: '9999' })).toBe(500);
    });

    it('normalizes flat/nested KYC webhook payloads and maps verification updates', () => {
      expect(
        normalizeKycWebhookPayload({
          id: 'evt_1',
          event: 'kyc.document.manual_review',
          companyId: 'comp_a',
          riderId: 'rider_1',
          documentId: 'doc_1',
          reasonCode: 'LOW_QUALITY',
        }),
      ).toMatchObject({
        eventId: 'evt_1',
        eventType: 'kyc.document.manual_review',
        eventKind: 'document_result',
        status: 'manual_review',
        companyId: 'comp_a',
        riderId: 'rider_1',
        documentId: 'doc_1',
        reasonCode: 'LOW_QUALITY',
      });
      expect(
        normalizeKycWebhookPayload({
          payload: {
            result: {
              status: 'approved',
              metadata: {},
              documentId: 'doc_2',
              documentType: 'insurance',
              expiresAt: '2027-01-01T00:00:00.000Z',
            },
            riderId: 'rider_2',
          },
        }),
      ).toMatchObject({
        eventKind: 'document_result',
        status: 'verified',
        riderId: 'rider_2',
        documentId: 'doc_2',
        documentType: 'insurance',
        expiresAt: '2027-01-01T00:00:00.000Z',
      });
      expect(normalizeKycWebhookPayload({ event: 'kyc.ping', payload: {} })).toMatchObject({
        eventKind: 'ignored',
      });

      const verified = buildKycDocumentVerificationUpdate({
        status: 'verified',
        providerName: 'kyc-provider',
        provider: 'vendor-kyc',
        reasonCode: 'OK',
        providerReference: 'ref_1',
        expiresAt: FUTURE,
        now: NOW,
        env: ENV,
      });
      expect(verified.set).toMatchObject({
        status: 'verified',
        verifiedAt: NOW,
        manualReview: false,
        recheckAt: new Date(NOW.getTime() + 30 * 86_400_000),
        verificationProvider: 'vendor-kyc',
        providerReference: 'ref_1',
        expiresAt: FUTURE,
      });
      expect(verified.unset).toMatchObject({
        rejectionReason: 1,
        manualReviewDueAt: 1,
        manualReviewSlaBreachedAt: 1,
      });

      const manual = buildKycDocumentVerificationUpdate({
        status: 'manual_review',
        providerName: 'manual-kyc',
        reasonCode: 'MANUAL',
        now: NOW,
        env: ENV,
      });
      expect(manual.set).toMatchObject({
        status: 'pending',
        manualReview: true,
        manualReviewDueAt: new Date(NOW.getTime() + 24 * 3_600_000),
      });
      expect(manual.unset).toMatchObject({
        verifiedAt: 1,
        rejectionReason: 1,
        recheckAt: 1,
        manualReviewSlaBreachedAt: 1,
      });

      const rejected = buildKycDocumentVerificationUpdate({
        status: 'rejected',
        providerName: 'kyc-provider',
        reasonCode: 'BAD_DOC',
        now: NOW,
        env: ENV,
      });
      expect(rejected.set).toMatchObject({
        status: 'rejected',
        rejectionReason: 'BAD_DOC',
        manualReview: false,
      });
      expect(rejected.unset).toMatchObject({ verifiedAt: 1, recheckAt: 1 });

      expect(
        isKycManualReviewSlaBreached(
          { manualReview: true, manualReviewDueAt: new Date(NOW.getTime() - 1) },
          NOW,
        ),
      ).toBe(true);
      expect(
        isKycManualReviewSlaBreached(
          { manualReview: true, manualReviewDueAt: new Date(NOW.getTime() + 1_000) },
          NOW,
        ),
      ).toBe(false);
      expect(isKycManualReviewSlaBreached({ manualReview: false, manualReviewDueAt: NOW }, NOW)).toBe(false);
    });
  });

  describe('KYC readiness report', () => {
    it('reports code/env readiness honestly and never marks live verification ready without provider refs', () => {
      const dev = buildDeliveryKycReadiness({ env: { NODE_ENV: 'test' }, now: NOW });
      expect(dev).toMatchObject({
        production: false,
        ok: true,
        liveVerificationReady: false,
        selectedProvider: 'dev',
        providerMode: 'dev',
      });
      expect(dev.warnings.some((line) => line.startsWith('kyc_provider_account'))).toBe(true);
      expect(dev.externalEvidence).toEqual({ providerAccount: false, manualFallbackSla: false });

      const production = buildDeliveryKycReadiness({
        env: {
          NODE_ENV: 'production',
          DELIVERY_ENABLED: 'true',
          DELIVERY_KYC_PROVIDER: 'provider',
          DELIVERY_KYC_API_KEY: 'kyc-key',
          DELIVERY_KYC_BASE_URL: 'https://kyc.example.test',
          DELIVERY_KYC_WEBHOOK_SECRET: 'kyc-whsec',
          DELIVERY_KYC_PROVIDER_ACCOUNT_REF: 'legal/kyc-vendor-account-2026',
          DELIVERY_KYC_MANUAL_FALLBACK_SLA_REF: 'ops/kyc-manual-review-sla-2026',
        },
        now: NOW,
      });
      expect(production).toMatchObject({
        production: true,
        ok: true,
        liveVerificationReady: true,
        selectedProvider: 'provider',
        providerMode: 'live',
      });
      expect(production.checks.find((check) => check.id === 'kyc_live_provider')).toMatchObject({
        ok: true,
        required: true,
      });
      expect(production.externalEvidence).toEqual({ providerAccount: true, manualFallbackSla: true });

      const manual = buildDeliveryKycReadiness({
        env: {
          NODE_ENV: 'production',
          DELIVERY_ENABLED: 'true',
          DELIVERY_KYC_PROVIDER: 'manual',
        },
        now: NOW,
      });
      expect(manual.liveVerificationReady).toBe(false);
      expect(manual.ok).toBe(false);
      expect(manual.blockers).toEqual(
        expect.arrayContaining([
          expect.stringContaining('kyc_live_provider'),
          expect.stringContaining('kyc_provider_account'),
          expect.stringContaining('kyc_manual_fallback_sla'),
        ]),
      );
    });
  });

  describe('KYC webhook service + maintenance', () => {
    it('applies verified/rejected/manual-review webhook results idempotently and refreshes readiness', async () => {
      const h = makeHarness();
      const verifiedPayload = {
        id: 'evt_kyc_1',
        type: 'kyc.document.verified',
        companyId: 'comp_a',
        riderId: 'rider_1',
        documentId: 'doc_1',
        reasonCode: 'OK',
        expiresAt: FUTURE.toISOString(),
      };
      const wh = signedKycWebhook(h, verifiedPayload);
      const ack = await h.service.handleWebhook(wh, { now: NOW, env: ENV });
      expect(ack).toEqual({
        received: true,
        eventId: 'evt_kyc_1',
        duplicate: false,
        handled: true,
        documentId: 'doc_1',
        riderId: 'rider_1',
        documentStatus: 'verified',
      });
      expect(h.documents.docs[0]).toMatchObject({
        status: 'verified',
        verifiedAt: NOW,
        manualReview: false,
        verificationProvider: 'dev-kyc',
        verificationReasonCode: 'OK',
        expiresAt: FUTURE,
        recheckAt: new Date(NOW.getTime() + 30 * 86_400_000),
        processedWebhookEvents: ['evt_kyc_1'],
      });
      expect(h.documents.docs[0].manualReviewDueAt).toBeUndefined();
      expect(h.profiles.refreshReadinessSnapshot).toHaveBeenCalledTimes(1);
      expect(h.profiles.refreshReadinessSnapshot).toHaveBeenCalledWith('comp_a', 'rider_1', NOW, ENV);
      expect(h.audit.write).toHaveBeenCalledWith(
        expect.objectContaining({
          action: 'delivery.kyc.webhook_processed',
          entity: 'rider.document',
          entityId: 'doc_1',
          after: expect.objectContaining({ eventId: 'evt_kyc_1', status: 'verified' }),
        }),
      );
      const payloadJson = JSON.stringify(h.audit.write.mock.calls);
      expect(payloadJson).not.toContain('s3://rider-docs/pan.jpg');

      const duplicate = await h.service.handleWebhook(wh, {
        now: new Date(NOW.getTime() + 1000),
        env: ENV,
      });
      expect(duplicate).toEqual({
        received: true,
        eventId: 'evt_kyc_1',
        duplicate: true,
        handled: true,
        documentId: 'doc_1',
        riderId: 'rider_1',
        documentStatus: 'verified',
      });
      expect(h.profiles.refreshReadinessSnapshot).toHaveBeenCalledTimes(1);
      expect(h.audit.write).toHaveBeenCalledTimes(1);

      // A distinct event can reject the same pending document.
      const h2 = makeHarness();
      const rejected = await h2.service.handleWebhook(
        signedKycWebhook(h2, {
          id: 'evt_kyc_reject',
          event: 'kyc.document.rejected',
          companyId: 'comp_a',
          riderId: 'rider_1',
          documentId: 'doc_1',
          reasonCode: 'DOC_BLURRY',
        }),
        { now: NOW, env: ENV },
      );
      expect(rejected).toMatchObject({ handled: true, documentStatus: 'rejected' });
      expect(h2.documents.docs[0]).toMatchObject({
        status: 'rejected',
        rejectionReason: 'DOC_BLURRY',
        manualReview: false,
        processedWebhookEvents: ['evt_kyc_reject'],
      });
      expect(h2.documents.docs[0].verifiedAt).toBeUndefined();
      expect(h2.documents.docs[0].recheckAt).toBeUndefined();

      const h3 = makeHarness({
        documents: [
          {
            documentId: 'doc_2',
            companyId: 'comp_a',
            riderId: 'rider_1',
            type: 'rc',
            status: 'verified',
            verifiedAt: new Date(NOW.getTime() - 10_000),
            fileReference: 's3://rider-docs/rc.jpg',
            manualReview: false,
            processedWebhookEvents: [],
          },
        ],
      });
      const manual = await h3.service.handleWebhook(
        signedKycWebhook(h3, {
          id: 'evt_kyc_manual',
          event: 'kyc.document.manual_review',
          payload: {
            result: {
              status: 'manual_review',
              companyId: 'comp_a',
              riderId: 'rider_1',
              documentId: 'doc_2',
              reasonCode: 'NEEDS_REVIEW',
            },
          },
        }),
        { now: NOW, env: ENV },
      );
      expect(manual).toMatchObject({ handled: true, documentStatus: 'pending' });
      expect(h3.documents.docs[0]).toMatchObject({
        status: 'pending',
        manualReview: true,
        manualReviewDueAt: new Date(NOW.getTime() + 24 * 3_600_000),
        verificationProvider: 'dev-kyc',
      });
      expect(h3.documents.docs[0].verifiedAt).toBeUndefined();
      expect(h3.documents.docs[0].recheckAt).toBeUndefined();
    });

    it('fails closed on invalid webhooks/signatures/references and ignores unsupported events', async () => {
      const h = makeHarness();
      const payload = {
        id: 'evt_1',
        type: 'kyc.document.verified',
        companyId: 'comp_a',
        riderId: 'rider_1',
        documentId: 'doc_1',
      };
      const wh = signedKycWebhook(h, payload);
      await expect(
        h.service.handleWebhook({ ...wh, signature: 'deadbeef' }, { now: NOW, env: ENV }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(
        h.service.handleWebhook({ rawBody: wh.rawBody, timestamp: wh.timestamp }, { now: NOW, env: ENV }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
      await expect(h.service.handleWebhook({} as any, { now: NOW, env: ENV })).rejects.toBeInstanceOf(
        BadRequestException,
      );
      await expect(
        h.service.handleWebhook(
          {
            rawBody: 'not-json',
            signature: (h.kyc as DevKycProvider).signWebhook(
              'not-json',
              String(Math.floor(Date.now() / 1000)),
            ),
            timestamp: String(Math.floor(Date.now() / 1000)),
          },
          { now: NOW, env: ENV },
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      await expect(
        h.service.handleWebhook(
          signedKycWebhook(h, {
            id: 'evt_missing_refs',
            type: 'kyc.document.verified',
            companyId: 'comp_a',
          }),
          { now: NOW, env: ENV },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'KYC_WEBHOOK_REFERENCE_REQUIRED' }),
      });
      await expect(
        h.service.handleWebhook(
          signedKycWebhook(h, {
            ...payload,
            id: 'evt_bad_expiry',
            expiresAt: 'not-a-date',
          }),
          { now: NOW, env: ENV },
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'KYC_WEBHOOK_EXPIRES_AT_INVALID' }),
      });

      const missingDoc = await h.service.handleWebhook(
        signedKycWebhook(h, { ...payload, id: 'evt_missing_doc', documentId: 'doc_missing' }),
        { now: NOW, env: ENV },
      );
      expect(missingDoc).toMatchObject({
        received: true,
        eventId: 'evt_missing_doc',
        handled: false,
        reason: 'KYC_DOCUMENT_NOT_FOUND',
      });
      const wrongTenant = await h.service.handleWebhook(
        signedKycWebhook(h, { ...payload, id: 'evt_wrong_tenant', companyId: 'comp_b' }),
        { now: NOW, env: ENV },
      );
      expect(wrongTenant).toMatchObject({ handled: false, reason: 'KYC_DOCUMENT_NOT_FOUND' });
      const unsupported = await h.service.handleWebhook(
        signedKycWebhook(h, { id: 'evt_ping', event: 'kyc.ping' }),
        { now: NOW, env: ENV },
      );
      expect(unsupported).toMatchObject({
        received: true,
        eventId: 'evt_ping',
        handled: false,
        reason: 'UNSUPPORTED_KYC_EVENT',
      });
      expect(h.documents.docs[0].status).toBe('pending');
      expect(h.documents.docs[0].processedWebhookEvents).toEqual([]);
      expect(h.profiles.refreshReadinessSnapshot).not.toHaveBeenCalled();

      const manual = makeHarness({ kyc: new ManualKycProvider() });
      await expect(
        manual.service.handleWebhook(
          { rawBody: JSON.stringify(payload), signature: 'x', timestamp: '1' },
          { now: NOW, env: ENV },
        ),
      ).rejects.toBeInstanceOf(ServiceUnavailableException);
    });

    it('flags manual-review SLA breaches once and rechecks due/expiring documents without faking failures', async () => {
      const provider = new DevKycProvider(ENV);
      const verifyDocument = jest.spyOn(provider, 'verifyDocument');
      verifyDocument.mockImplementation(async (input) => {
        if (input.riderId === 'rider_fail') {
          throw new ServiceUnavailableException({ code: 'KYC_PROVIDER_UNAVAILABLE', reason: 'TIMEOUT' });
        }
        if (input.documentType === 'puc') {
          return {
            status: 'manual_review',
            provider: 'dev-kyc',
            reasonCode: 'DEV_FIXTURE_MANUAL_REVIEW',
            checkedAt: NOW.toISOString(),
            devMode: true,
            manualReview: true,
          };
        }
        if (input.documentType === 'insurance') {
          return {
            status: 'rejected',
            provider: 'dev-kyc',
            reasonCode: 'POLICY_LAPSED',
            checkedAt: NOW.toISOString(),
            devMode: true,
          };
        }
        return {
          status: 'verified',
          provider: 'dev-kyc',
          reasonCode: 'DEV_FIXTURE_VERIFIED',
          checkedAt: NOW.toISOString(),
          devMode: true,
          providerReference: input.providerReference || 'dev_ref_1',
        };
      });
      const documents = [
        {
          documentId: 'doc_sla',
          companyId: 'comp_a',
          riderId: 'rider_1',
          type: 'aadhaar',
          status: 'pending',
          manualReview: true,
          manualReviewDueAt: new Date(NOW.getTime() - 60_000),
          fileReference: 's3://rider-docs/a.jpg',
          processedWebhookEvents: [],
        },
        {
          documentId: 'doc_recheck_ok',
          companyId: 'comp_a',
          riderId: 'rider_1',
          type: 'rc',
          status: 'verified',
          verifiedAt: new Date(NOW.getTime() - 40 * 86_400_000),
          expiresAt: FUTURE,
          recheckAt: new Date(NOW.getTime() - 1_000),
          fileReference: 's3://rider-docs/rc.jpg',
          providerReference: 'ref_rc',
          manualReview: false,
          processedWebhookEvents: [],
        },
        {
          documentId: 'doc_expiring_legacy',
          companyId: 'comp_a',
          riderId: 'rider_2',
          type: 'insurance',
          status: 'approved',
          expiresAt: new Date(NOW.getTime() + 3 * 86_400_000),
          fileReference: 's3://rider-docs/ins.jpg',
          manualReview: false,
          processedWebhookEvents: [],
        },
        {
          documentId: 'doc_manual',
          companyId: 'comp_a',
          riderId: 'rider_3',
          type: 'puc',
          status: 'verified',
          verifiedAt: new Date(NOW.getTime() - 20 * 86_400_000),
          expiresAt: FUTURE,
          recheckAt: new Date(NOW.getTime() - 2_000),
          fileReference: 's3://rider-docs/puc.jpg',
          manualReview: false,
          processedWebhookEvents: [],
        },
        {
          documentId: 'doc_fail',
          companyId: 'comp_a',
          riderId: 'rider_fail',
          type: 'pan',
          status: 'approved',
          expiresAt: FUTURE,
          recheckAt: new Date(NOW.getTime() - 3_000),
          fileReference: 's3://rider-docs/pan.jpg',
          manualReview: false,
          processedWebhookEvents: [],
        },
      ];
      const h = makeHarness({ documents, kyc: provider });
      const result = await h.service.runMaintenance({ now: NOW, env: ENV });
      expect(result).toMatchObject({
        job: 'delivery-kyc-maintenance',
        manualReviewDue: 1,
        manualReviewBreached: 1,
        recheckScanned: 4,
        rechecked: 3,
        rejected: 1,
        manualReview: 1,
        failed: 1,
      });
      const sla = h.documents.docs.find((doc) => doc.documentId === 'doc_sla');
      expect(sla.manualReviewSlaBreachedAt).toEqual(NOW);
      const okDoc = h.documents.docs.find((doc) => doc.documentId === 'doc_recheck_ok');
      expect(okDoc.status).toBe('verified');
      expect(okDoc.lastRecheckAt).toEqual(NOW);
      expect(okDoc.recheckAt).toEqual(new Date(NOW.getTime() + 30 * 86_400_000));
      expect(okDoc.lastRecheckError).toBeUndefined();
      expect(verifyDocument).toHaveBeenCalledWith(
        expect.objectContaining({
          riderId: 'rider_1',
          documentType: 'rc',
          documentNumber: '',
          documentRef: 's3://rider-docs/rc.jpg',
          providerReference: 'ref_rc',
        }),
      );
      const insDoc = h.documents.docs.find((doc) => doc.documentId === 'doc_expiring_legacy');
      expect(insDoc.status).toBe('rejected');
      expect(insDoc.rejectionReason).toBe('POLICY_LAPSED');
      const pucDoc = h.documents.docs.find((doc) => doc.documentId === 'doc_manual');
      expect(pucDoc).toMatchObject({
        status: 'pending',
        manualReview: true,
        manualReviewDueAt: new Date(NOW.getTime() + 24 * 3_600_000),
      });
      const failDoc = h.documents.docs.find((doc) => doc.documentId === 'doc_fail');
      expect(failDoc.status).toBe('approved');
      expect(failDoc.lastRecheckError).toBe('TIMEOUT');
      expect(failDoc.recheckAt).toEqual(new Date(NOW.getTime() - 3_000));
      expect(
        h.audit.write.mock.calls.some((call: any[]) => call[0]?.action === 'delivery.kyc.manual_review_sla_breached'),
      ).toBe(true);
      expect(
        h.audit.write.mock.calls.some((call: any[]) => call[0]?.action === 'delivery.kyc.document_rechecked'),
      ).toBe(true);
      expect(h.profiles.refreshReadinessSnapshot).toHaveBeenCalledTimes(3);
      const auditJson = JSON.stringify(h.audit.write.mock.calls);
      expect(auditJson).not.toContain('s3://rider-docs/');
      expect(auditJson).not.toContain('ABCDE1234F');

      // Second run: SLA breach already marked, failed recheck retried, no duplicate breach audit.
      verifyDocument.mockClear();
      const second = await h.service.runMaintenance({ now: new Date(NOW.getTime() + 1_000), env: ENV });
      expect(second.manualReviewDue).toBe(0);
      expect(second.manualReviewBreached).toBe(0);
      expect(second.recheckScanned).toBe(1);
      expect(second.failed).toBe(1);
    });

    it('exposes webhook controller metadata and delegates header/raw-body handling', async () => {
      const kyc = { handleWebhook: jest.fn(async () => ({ received: true, eventId: 'evt_1', duplicate: false, handled: true })) };
      const controller = new DeliveryKycController(kyc as any);
      expect(Reflect.getMetadata(PATH_METADATA, DeliveryKycController)).toBe('webhook/delivery');
      expect(Reflect.getMetadata(PATH_METADATA, DeliveryKycController.prototype.kycWebhook)).toBe('kyc');
      expect(Reflect.getMetadata(METHOD_METADATA, DeliveryKycController.prototype.kycWebhook)).toBe(RequestMethod.POST);
      expect(Reflect.getMetadata(HTTP_CODE_METADATA, DeliveryKycController.prototype.kycWebhook)).toBe(200);
      expect(Reflect.getMetadata(IS_PUBLIC_KEY, DeliveryKycController.prototype.kycWebhook)).toBe(true);
      await controller.kycWebhook(
        { rawBody: Buffer.from('{"type":"kyc.document.verified"}') },
        'sig-delivery',
        '123',
        'evt_delivery',
        'sig-kyc',
        'evt_kyc',
      );
      expect(kyc.handleWebhook).toHaveBeenCalledWith({
        rawBody: Buffer.from('{"type":"kyc.document.verified"}'),
        signature: 'sig-delivery',
        timestamp: '123',
        eventId: 'evt_kyc',
      });
      await controller.kycWebhook({ body: { id: 'evt_body' } }, undefined, undefined, undefined, 'sig-kyc', undefined);
      expect(kyc.handleWebhook).toHaveBeenLastCalledWith({
        rawBody: JSON.stringify({ id: 'evt_body' }),
        signature: 'sig-kyc',
        timestamp: undefined,
      });
    });
  });
});
