/**
 * Phase 5 harden: role-based navigation code-split chunks.
 *
 * Each role's pages load as a separate lazy chunk so a tenant admin never
 * downloads superadmin/partner/support/driver bundles (and vice versa).
 * The router consumes these via React.lazy with explicit chunk names.
 */

export const NAV_CHUNKS = {
  superadmin: 'superadmin-pages',
  partner: 'partner-pages',
  support: 'support-pages',
  driver: 'driver-pages',
} as const;

export type NavChunkRole = keyof typeof NAV_CHUNKS;
