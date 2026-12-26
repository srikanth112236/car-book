import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import { DELIVERY_ROUTES } from './delivery-route-manifest';
import { buildDeliveryOpenApiDocument } from './delivery-openapi';
import { DELIVERY_DTO_REGISTRY, resolveDtoClass } from './dto-registry';
import {
  DELIVERY_API_VERSION,
  DELIVERY_CONTRACT_VERSION,
  DELIVERY_HEADERS,
  DELIVERY_IDEMPOTENCY_KEY_PATTERN,
} from './contract-headers';
import {
  CodUpiConfirmDto,
  DeliveryBookRequestDto,
  DeliveryProofVerifyDto,
  DeliveryQuoteRequestDto,
  DeliveryServiceabilityRequestDto,
  RiderAvailabilityActionDto,
  RiderLocationPingDto,
  RiderOtpVerifyDto,
} from './index';

function errorsOf(cls: new () => unknown, plain: Record<string, unknown>): string[] {
  const instance = plainToInstance(cls as never, plain);
  return validateSync(instance as object, { whitelist: true, forbidNonWhitelisted: true }).map((e) => e.property);
}

const validParcel = {
  category: 'small_parcel',
  weightKg: 1.5,
  dimensionsCm: { lengthCm: 20, widthCm: 15, heightCm: 10 },
  prohibitedAttestation: true,
};

const validAddress = { pincode: '560001', locality: 'Indiranagar', geo: { lat: 12.9716, lng: 77.5946 } };

describe('delivery API contracts (Chunk 0.2)', () => {
  const doc = buildDeliveryOpenApiDocument() as any;

  it('declares version + header contract constants', () => {
    expect(DELIVERY_API_VERSION).toBe('1');
    expect(DELIVERY_CONTRACT_VERSION).toBe('2026-12-19');
    expect(DELIVERY_HEADERS.apiVersion).toBe('X-API-Version');
    expect(DELIVERY_HEADERS.idempotencyKey).toBe('Idempotency-Key');
    expect(DELIVERY_HEADERS.webhookSignature).toBe('X-Delivery-Signature');
    expect(DELIVERY_HEADERS.webhookTimestamp).toBe('X-Delivery-Timestamp');
    expect(DELIVERY_IDEMPOTENCY_KEY_PATTERN).toContain('{8,128}');
  });

  it('registers every manifest DTO name in the DTO registry and OpenAPI components', () => {
    const missingRegistry: string[] = [];
    const missingSchema: string[] = [];
    for (const route of DELIVERY_ROUTES) {
      for (const name of [route.requestDto, route.queryDto, route.responseDto]) {
        if (!name) continue;
        if (!resolveDtoClass(name)) missingRegistry.push(`${route.operationId}:${name}`);
        const clean = name.endsWith('[]') ? name.slice(0, -2) : name;
        if (!doc.components.schemas[clean]) missingSchema.push(`${route.operationId}:${clean}`);
      }
    }
    expect(missingRegistry).toEqual([]);
    expect(missingSchema).toEqual([]);
    expect(Object.keys(DELIVERY_DTO_REGISTRY).length).toBeGreaterThan(60);
  });

  it('has unique operationIds and every required Section 11 route group', () => {
    const ids = DELIVERY_ROUTES.map((r) => r.operationId);
    expect(new Set(ids).size).toBe(ids.length);
    const paths = DELIVERY_ROUTES.map((r) => `${r.method} ${r.path}`);
    for (const required of [
      'POST /api/v1/public/marketplace/delivery/serviceability',
      'POST /api/v1/public/marketplace/delivery/quote',
      'POST /api/v1/public/marketplace/delivery/bookings/lookup',
      'POST /api/v1/portal/auth/register',
      'POST /api/v1/portal/marketplace/delivery/book',
      'GET /api/v1/portal/marketplace/delivery/bookings',
      'GET /api/v1/portal/marketplace/delivery/bookings/{id}',
      'GET /api/v1/portal/marketplace/delivery/me',
      'GET /api/v1/public/marketplace/delivery/track/{token}',
      'POST /api/v1/rider/auth/otp/request',
      'POST /api/v1/rider/auth/otp/verify',
      'POST /api/v1/rider/offers/{id}/accept',
      'POST /api/v1/rider/offers/{id}/decline',
      'POST /api/v1/rider/subscription/plans/{code}/purchase',
      'POST /api/v1/admin/delivery/jobs/{id}/reassign',
      'POST /api/v1/admin/riders/{id}/verify',
      'GET /api/v1/admin/rider-payouts',
      'GET /api/v1/seller/delivery/jobs',
      'POST /webhook/delivery/payment',
      'POST /webhook/delivery/kyc',
    ]) {
      expect(paths).toContain(required);
    }
  });

  it('marks money/job-state mutations as idempotent and defines security schemes', () => {
    const byPath = (method: string, path: string) => doc.paths[path][method];
    const book = byPath('post', '/api/v1/portal/marketplace/delivery/book');
    expect(book.parameters.find((p: any) => p.name === 'Idempotency-Key' && p.in === 'header' && p.required)).toBeTruthy();
    expect(book.security).toEqual([{ customerBearer: [] }]);
    expect(doc.components.securitySchemes.customerBearer).toBeTruthy();
    expect(doc.paths['/api/v1/public/marketplace/delivery/book']).toBeUndefined();
    const register = byPath('post', '/api/v1/portal/auth/register');
    expect(register.security).toEqual([]);
    const accept = byPath('post', '/api/v1/rider/offers/{id}/accept');
    expect(accept.parameters.find((p: any) => p.name === 'Idempotency-Key' && p.required)).toBeTruthy();
    expect(accept.security).toEqual([{ riderBearer: [] }]);
    const reassign = byPath('post', '/api/v1/admin/delivery/jobs/{id}/reassign');
    expect(reassign.security).toEqual([{ bearerAuth: [] }]);
    const webhook = byPath('post', '/webhook/delivery/payment');
    expect(webhook.security).toEqual([{ webhookSignature: [] }]);
    expect(webhook.parameters.find((p: any) => p.name === 'X-Delivery-Signature' && p.required)).toBeTruthy();
    expect(webhook.parameters.find((p: any) => p.name === 'X-Delivery-Timestamp' && p.required)).toBeTruthy();
    expect(doc.components.securitySchemes.riderBearer).toBeTruthy();
    expect(doc.components.securitySchemes.webhookSignature).toBeTruthy();
    // Public serviceability does not require an idempotency key
    const svc = byPath('post', '/api/v1/public/marketplace/delivery/serviceability');
    expect(svc.parameters?.find((p: any) => p.name === 'Idempotency-Key')).toBeUndefined();
  });

  it('puts X-API-Version and X-Correlation-Id headers on every 2xx response', () => {
    for (const [path, methods] of Object.entries(doc.paths)) {
      for (const [method, op] of Object.entries(methods as Record<string, any>)) {
        const successCode = Object.keys(op.responses).find((code) => code.startsWith('2'));
        expect(successCode).toBeTruthy();
        const headers = op.responses[successCode!].headers;
        expect(headers[DELIVERY_HEADERS.apiVersion]).toBeTruthy();
        expect(headers[DELIVERY_HEADERS.correlationId]).toBeTruthy();
        expect(method).toBeTruthy();
        expect(path).toBeTruthy();
      }
    }
  });

  it('generates nested/array/enum schemas for the core quote contract', () => {
    const quote = doc.components.schemas.DeliveryQuoteResponseDto;
    expect(quote.properties.lineItems.items.$ref).toBe('#/components/schemas/LineItemDto');
    expect(quote.properties.cancellationSchedule.items.$ref).toBe('#/components/schemas/DeliveryCancellationRuleDto');
    expect(quote.properties.insurance.$ref).toBe('#/components/schemas/DeliveryQuoteInsuranceDto');
    expect(quote.properties.vehicleClass.enum).toEqual(['2W', '3W', 'TEMPO', 'MINI_TRUCK', 'TRUCK']);
    expect(doc.components.schemas.DeliveryAddressDto.properties.geo.$ref).toBe('#/components/schemas/GeoPointDto');
    expect(doc.components.schemas.DeliveryAddressDto.required).toContain('pincode');
  });

  describe('DTO validation', () => {
    it('accepts a valid serviceability request and rejects bad pincode / missing attestation', () => {
      const valid = { pickup: validAddress, drop: { pincode: '560034' }, parcel: validParcel };
      expect(errorsOf(DeliveryServiceabilityRequestDto, valid)).toEqual([]);
      expect(errorsOf(DeliveryServiceabilityRequestDto, { ...valid, pickup: { pincode: '01234' } })).toContain('pickup');
      expect(errorsOf(DeliveryServiceabilityRequestDto, { ...valid, parcel: { ...validParcel, prohibitedAttestation: false } })).toContain('parcel');
      expect(errorsOf(DeliveryServiceabilityRequestDto, { ...valid, parcel: { ...validParcel, weightKg: 0 } })).toContain('parcel');
    });

    it('rejects unsupported vehicle class and unknown fields on quote request', () => {
      const valid = { pickup: validAddress, drop: { pincode: '560034' }, parcel: validParcel, vehicleClass: '3W' };
      expect(errorsOf(DeliveryQuoteRequestDto, valid)).toEqual([]);
      expect(errorsOf(DeliveryQuoteRequestDto, { ...valid, vehicleClass: 'JCB' })).toContain('vehicleClass');
      expect(errorsOf(DeliveryQuoteRequestDto, { ...valid, pickup: { ...validAddress, geo: { lat: 91, lng: 77 } } })).toContain('pickup');
    });

    it('requires terms acceptance and prepaid payment mode on booking (D7)', () => {
      const valid = {
        quoteToken: 'x'.repeat(32),
        contact: { name: 'Asha', phone: '9876543210' },
        termsAccepted: true,
        paymentMode: 'prepaid',
      };
      expect(errorsOf(DeliveryBookRequestDto, valid)).toEqual([]);
      expect(errorsOf(DeliveryBookRequestDto, { ...valid, termsAccepted: false })).toContain('termsAccepted');
      expect(errorsOf(DeliveryBookRequestDto, { ...valid, paymentMode: 'cod' })).toContain('paymentMode');
      expect(errorsOf(DeliveryBookRequestDto, { ...valid, contact: { name: 'Asha', phone: '12345' } })).toContain('contact');
    });

    it('validates handover proof OTP, rider OTP, availability and location pings', () => {
      expect(errorsOf(DeliveryProofVerifyDto, { stage: 'pickup', otp: '4821' })).toEqual([]);
      expect(errorsOf(DeliveryProofVerifyDto, { stage: 'pickup', otp: '12' })).toContain('otp');
      expect(errorsOf(RiderOtpVerifyDto, { phone: '9876543210', otp: '123456', deviceId: 'pwa-device-1' })).toEqual([]);
      expect(errorsOf(RiderOtpVerifyDto, { phone: '9876543210', otp: '123456' })).toContain('deviceId');
      expect(errorsOf(RiderAvailabilityActionDto, { reason: 'break' })).toEqual([]);
      expect(errorsOf(RiderLocationPingDto, { lat: 12.97, lng: 77.59, accuracyM: 12, seq: 1, ts: new Date().toISOString() })).toEqual([]);
      expect(errorsOf(RiderLocationPingDto, { lat: 200, lng: 77.59, accuracyM: 12, seq: 1, ts: new Date().toISOString() })).toContain('lat');
    });

    it('keeps COD contract reserved but strictly validated (Phase 1 disabled by flag)', () => {
      expect(errorsOf(CodUpiConfirmDto, { upiRef: 'UPI123456', amount: 250 })).toEqual([]);
      expect(errorsOf(CodUpiConfirmDto, { upiRef: 'UPI123456', amount: 0 })).toContain('amount');
    });
  });
});
