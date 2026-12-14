import * as crypto from 'crypto';

const ACCESS_COOKIE = 'wh_access';
const REFRESH_COOKIE = 'wh_refresh';
const CSRF_COOKIE = 'wh_csrf';

function attrs(maxAgeSeconds: number) {
  const secure = process.env.NODE_ENV === 'production' ? '; Secure' : '';
  return `; Path=/; HttpOnly; SameSite=Lax; Max-Age=${maxAgeSeconds}${secure}`;
}

export function readCookie(req: any, name: string): string | undefined {
  const raw = String(req?.headers?.cookie || '');
  if (!raw) return undefined;
  for (const part of raw.split(';')) {
    const index = part.indexOf('=');
    if (index < 0) continue;
    if (part.slice(0, index).trim() === name) {
      return decodeURIComponent(part.slice(index + 1).trim());
    }
  }
  return undefined;
}

export function setAuthCookies(res: any, accessToken: string, refreshToken: string) {
  const csrf = crypto.randomBytes(24).toString('base64url');
  res.append('Set-Cookie', `${ACCESS_COOKIE}=${encodeURIComponent(accessToken)}${attrs(15 * 60)}`);
  res.append('Set-Cookie', `${REFRESH_COOKIE}=${encodeURIComponent(refreshToken)}${attrs(30 * 24 * 3600)}`);
  // CSRF token is intentionally readable by the browser and must be sent back
  // in x-csrf-token for cookie-authenticated state-changing requests.
  res.append('Set-Cookie', `${CSRF_COOKIE}=${encodeURIComponent(csrf)}; Path=/; SameSite=Lax; Max-Age=${30 * 24 * 3600}`);
}

export function clearAuthCookies(res: any) {
  for (const name of [ACCESS_COOKIE, REFRESH_COOKIE, CSRF_COOKIE]) {
    res.append('Set-Cookie', `${name}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0`);
  }
}

export function accessTokenFromCookie(req: any) {
  return readCookie(req, ACCESS_COOKIE);
}

export function refreshTokenFromCookie(req: any) {
  return readCookie(req, REFRESH_COOKIE);
}

export function csrfFromCookie(req: any) {
  return readCookie(req, CSRF_COOKIE);
}

export function csrfHeader(req: any) {
  return String(req?.headers?.['x-csrf-token'] || '');
}
