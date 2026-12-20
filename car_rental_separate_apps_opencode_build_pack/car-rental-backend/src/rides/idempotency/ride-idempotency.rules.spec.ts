import { BadRequestException } from '@nestjs/common';
import {
  RIDE_IDEMPOTENCY_DEFAULT_LEASE_SECONDS,
  RIDE_IDEMPOTENCY_MAX_WAIT_MS,
  buildRideRequestScope,
  hashRideIdempotencyKey,
  hashRideRequestPayload,
  normalizeRideIdempotencyKey,
  resolveRideIdempotencyLeaseSeconds,
  resolveRideIdempotencyWaitMs,
  sanitizeRideIdempotencyBody,
  stableRideStringify,
} from './ride-idempotency.rules';

describe('rides idempotency rules (Phase 1.1)', () => {
  it('normalizes keys with the contract pattern', () => {
    expect(normalizeRideIdempotencyKey('  zone-create:abc_1 ')).toBe('zone-create:abc_1');
    expect(() => normalizeRideIdempotencyKey('short')).toThrow(BadRequestException);
    expect(() => normalizeRideIdempotencyKey('bad key with spaces')).toThrow(BadRequestException);
    expect(() => normalizeRideIdempotencyKey(undefined)).toThrow(BadRequestException);
  });

  it('hashes payloads deterministically regardless of key order', () => {
    expect(stableRideStringify({ b: 1, a: 2, c: undefined })).toBe('{"a":2,"b":1}');
    expect(stableRideStringify([1, undefined, { z: 1, a: 2 }])).toBe('[1,null,{"a":2,"z":1}]');
    expect(hashRideRequestPayload({ body: { b: 1, a: 2 } })).toBe(hashRideRequestPayload({ body: { a: 2, b: 1 } }));
    expect(hashRideRequestPayload({ body: { a: 1 } })).not.toBe(hashRideRequestPayload({ body: { a: 2 } }));
    expect(hashRideIdempotencyKey('scope', 'key')).toMatch(/^[a-f0-9]{64}$/);
    expect(hashRideIdempotencyKey('scope', 'key')).not.toBe(hashRideIdempotencyKey('scope', 'key2'));
  });

  it('builds request scopes from method/path/tenant/actor', () => {
    expect(
      buildRideRequestScope({ method: 'post', path: '/api/v1/admin/rides/zones/', companyId: 'comp_a', actorId: 'u1' }),
    ).toBe('POST /api/v1/admin/rides/zones|company:comp_a|actor:u1');
    expect(buildRideRequestScope({ method: 'GET', path: '/x?y=1' })).toBe('GET /x');
  });

  it('sanitizes replay bodies and clamps env lease/wait settings', () => {
    expect(sanitizeRideIdempotencyBody(null)).toBeNull();
    expect(sanitizeRideIdempotencyBody({ ok: true })).toEqual({ ok: true });
    expect(resolveRideIdempotencyLeaseSeconds({})).toBe(RIDE_IDEMPOTENCY_DEFAULT_LEASE_SECONDS);
    expect(resolveRideIdempotencyLeaseSeconds({ RIDE_IDEMPOTENCY_LEASE_SECONDS: '1' })).toBe(5);
    expect(resolveRideIdempotencyLeaseSeconds({ RIDE_IDEMPOTENCY_LEASE_SECONDS: '99999' })).toBe(600);
    expect(resolveRideIdempotencyWaitMs({})).toBe(3000);
    expect(resolveRideIdempotencyWaitMs({ RIDE_IDEMPOTENCY_WAIT_MS: '-5' })).toBe(0);
    expect(resolveRideIdempotencyWaitMs({ RIDE_IDEMPOTENCY_WAIT_MS: '99999' })).toBe(RIDE_IDEMPOTENCY_MAX_WAIT_MS);
  });
});
