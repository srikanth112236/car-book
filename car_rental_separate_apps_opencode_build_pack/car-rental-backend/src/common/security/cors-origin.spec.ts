import { allowedCorsOrigins, isCorsOriginAllowed } from './cors-origin';

describe('CORS origin policy', () => {
  it('rejects localhost in production', () => {
    const allowed = allowedCorsOrigins({
      webUrl: 'https://app.wheelhouse.test',
      extraOrigins: 'https://staging.wheelhouse.test',
      isProduction: true,
    });

    expect(allowed).not.toContain('http://localhost:5173');
    expect(isCorsOriginAllowed('http://localhost:5173', allowed, true)).toBe(false);
    expect(isCorsOriginAllowed('http://localhost:9999', allowed, true)).toBe(false);
    expect(isCorsOriginAllowed('http://127.0.0.1:5174', allowed, true)).toBe(false);
    expect(isCorsOriginAllowed('https://evil.test', allowed, true)).toBe(false);
  });

  it('allows the configured and extra production origins', () => {
    const allowed = allowedCorsOrigins({
      webUrl: 'https://app.wheelhouse.test, https://www.wheelhouse.test',
      extraOrigins: 'https://staging.wheelhouse.test',
      isProduction: true,
    });

    expect(isCorsOriginAllowed('https://app.wheelhouse.test', allowed, true)).toBe(true);
    expect(isCorsOriginAllowed('https://www.wheelhouse.test', allowed, true)).toBe(true);
    expect(isCorsOriginAllowed('https://staging.wheelhouse.test', allowed, true)).toBe(true);
  });

  it('keeps the loopback wildcard in development only', () => {
    const allowed = allowedCorsOrigins({ webUrl: '', isProduction: false });

    expect(isCorsOriginAllowed('http://localhost:5173', allowed, false)).toBe(true);
    expect(isCorsOriginAllowed('http://localhost:4321', allowed, false)).toBe(true);
    expect(isCorsOriginAllowed('http://127.0.0.1:5174', allowed, false)).toBe(true);
    expect(isCorsOriginAllowed('https://evil.test', allowed, false)).toBe(false);
  });

  it('allows requests without an Origin header (server-to-server, curl)', () => {
    const allowed = allowedCorsOrigins({ webUrl: 'https://app.wheelhouse.test', isProduction: true });
    expect(isCorsOriginAllowed(undefined, allowed, true)).toBe(true);
  });

  it('does not fall back to localhost when production WEB_URL is unset', () => {
    const allowed = allowedCorsOrigins({ webUrl: '', isProduction: true });
    expect(allowed).toEqual([]);
    expect(isCorsOriginAllowed('http://localhost:5173', allowed, true)).toBe(false);
  });
});
