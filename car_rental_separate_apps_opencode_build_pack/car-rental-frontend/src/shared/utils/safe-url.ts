/** Phase 5 harden: image/logo URL allowlist + filename sanitizer. */

const SAFE_IMAGE_RE = /^(https:|blob:|data:image\/)/;

/** Allow only https:, blob:, and data:image/ URLs for rendered images. */
export function isSafeImageUrl(url: unknown): url is string {
  if (typeof url !== 'string' || !url) return false;
  const v = url.trim();
  if (!SAFE_IMAGE_RE.test(v)) return false;
  if (/[\s<>"'`]/.test(v)) return false;
  if (/^data:image\//.test(v) && /<script|javascript:/i.test(v)) return false;
  return true;
}

/** Strip path segments and unsafe chars from a download filename. */
export function sanitizeFilename(name: unknown, fallback = 'document'): string {
  const base = String(name ?? fallback)
    .split(/[\\/]/)
    .pop()!
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^\.+/, '')
    .slice(0, 80);
  return base || fallback;
}
