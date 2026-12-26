/**
 * Safe push-notification deep link helpers (Phase 7.4).
 *
 * Service-worker notification clicks and foreground push messages may carry
 * arbitrary payload strings. Only same-origin http(s) paths are accepted so a
 * forged/external deepLink can never navigate the app to another origin or a
 * script URL.
 */

export interface SafePushDeepLink {
  path: string;
  href: string;
  origin: string;
}

export type ResolvePushDeepLinkResult =
  | { ok: true; target: SafePushDeepLink }
  | { ok: false; reason: 'invalid' | 'external' | 'unsafe' };

function currentOrigin(): string {
  try {
    if (typeof window !== 'undefined' && window.location?.origin) return window.location.origin;
    if (typeof self !== 'undefined' && (self as any).location?.origin) {
      return (self as any).location.origin;
    }
  } catch {
    /* ignore */
  }
  return 'http://localhost';
}

function hasUnsafeCharacters(text: string): boolean {
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i);
    if (code < 32 || code === 127 || text[i] === '\\') return true;
  }
  return false;
}

export function resolveSafePushDeepLink(
  raw: unknown,
  originInput?: string,
): ResolvePushDeepLinkResult {
  let rawText = typeof raw === 'string' ? raw.trim() : '';
  if (!rawText || rawText.length > 1000) return { ok: false, reason: 'invalid' };
  if (hasUnsafeCharacters(rawText)) {
    return { ok: false, reason: 'unsafe' };
  }
  // Native rewards pushes use custom app schemes; map them to the equivalent
  // same-origin web routes before the same-origin/security checks below.
  const scheme = rawText.match(/^([a-z][a-z0-9+.-]*):\/\//i)?.[1]?.toLowerCase();
  if (scheme === 'wheelhouse-captain') {
    rawText = /free-day/i.test(rawText) ? '/rider/milestones?tab=wallet' : '/rider/milestones';
  } else if (scheme === 'wheelhouse') {
    rawText = '/portal/rewards';
  }
  if (/^[a-z][a-z0-9+.-]*:/i.test(rawText) && !/^https?:\/\//i.test(rawText)) {
    return { ok: false, reason: 'unsafe' };
  }
  if (rawText.startsWith('//')) return { ok: false, reason: 'unsafe' };
  if (rawText.startsWith('/') && rawText.includes('..')) return { ok: false, reason: 'unsafe' };
  let origin = String(originInput ?? currentOrigin()).trim();
  try {
    origin = new URL(origin).origin;
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  let url: URL;
  try {
    url = new URL(rawText, origin);
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  if (url.origin !== origin) return { ok: false, reason: 'external' };
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { ok: false, reason: 'unsafe' };
  }
  if (!url.pathname.startsWith('/')) return { ok: false, reason: 'invalid' };
  return {
    ok: true,
    target: {
      path: `${url.pathname}${url.search}${url.hash}`,
      href: url.href,
      origin,
    },
  };
}

export type RidePushRole = 'customer' | 'rider' | 'tracking' | 'ops' | 'settlements';

/**
 * Build the canonical in-app deep link for a ride push notification. Mirrors
 * the app routes: customer detail, rider mode, public share tracking, admin
 * live ops and settlement exceptions.
 */
export function buildRidePushDeepLink(input: {
  role: RidePushRole;
  rideId?: string;
  shareToken?: string;
  section?: string;
}): string | null {
  const role = String(input?.role ?? '').trim();
  const rideId = String(input?.rideId ?? '').trim();
  const shareToken = String(input?.shareToken ?? '').trim();
  if (role === 'rider') return '/rider/ride';
  if (role === 'customer') {
    return rideId ? `/customer/rides/${encodeURIComponent(rideId)}` : '/customer/rides';
  }
  if (role === 'tracking') {
    return shareToken ? `/rides/track/${encodeURIComponent(shareToken)}` : null;
  }
  if (role === 'ops') {
    return rideId
      ? `/admin/rides/ops?rideId=${encodeURIComponent(rideId)}`
      : '/admin/rides/ops';
  }
  if (role === 'settlements') return '/admin/rides/settlements';
  return null;
}

/**
 * Extract a safe deep link from the normalized push payload shape used by the
 * service worker and delivery push clients (top-level or nested data).
 */
export function resolvePushPayloadDeepLink(
  payload: Record<string, any> | null | undefined,
  origin?: string,
): SafePushDeepLink | null {
  if (!payload || typeof payload !== 'object') return null;
  const data =
    payload.data && typeof payload.data === 'object' && !Array.isArray(payload.data)
      ? payload.data
      : {};
  const raw = payload.deepLink ?? data.deepLink ?? payload.url ?? data.url;
  const result = resolveSafePushDeepLink(raw, origin);
  return result.ok ? result.target : null;
}
