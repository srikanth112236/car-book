import { describe, expect, it } from 'vitest';
import { permissionsFromToken } from './permissions';

function tokenWithPayload(payload: Record<string, unknown>): string {
  const encode = (value: Record<string, unknown>) =>
    btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return `${encode({ alg: 'none' })}.${encode(payload)}.signature`;
}

describe('permissionsFromToken', () => {
  it('returns an empty list when no token is provided', () => {
    expect(permissionsFromToken(undefined)).toEqual([]);
  });

  it('reads the permissions array from the JWT payload', () => {
    const token = tokenWithPayload({ permissions: ['bookings.view', 'payments.manage'] });
    expect(permissionsFromToken(token)).toEqual(['bookings.view', 'payments.manage']);
  });

  it('returns an empty list for malformed tokens instead of throwing', () => {
    expect(permissionsFromToken('not-a-jwt')).toEqual([]);
    expect(permissionsFromToken('a.!!!.c')).toEqual([]);
  });

  it('returns an empty list when the payload has no permissions', () => {
    expect(permissionsFromToken(tokenWithPayload({ role: 'CUSTOMER' }))).toEqual([]);
  });
});
