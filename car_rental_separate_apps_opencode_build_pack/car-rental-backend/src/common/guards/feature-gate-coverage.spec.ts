import fs from 'fs';
import path from 'path';

/**
 * S6 coverage gate: every premium controller must carry a class-level
 * @RequireFeature so no route in that module can bypass entitlement checks.
 * Mixed/public controllers (settings, uploads, health, auth, superadmin) are
 * covered by method-level decorators or are intentionally ungated.
 */
const PREMIUM_CONTROLLERS: Record<string, string> = {
  'bookings.controller.ts': 'crmBookings',
  'crm.controller.ts': 'crmBookings',
  'fleet.controller.ts': 'assetClasses10',
  'fleet-ops.controller.ts': 'assetClasses10',
  'rate-card.controller.ts': 'rateCardsAvailability',
  'ops.controller.ts': 'dispatchDriverDuty',
  'ai.controller.ts': 'dispatchDriverDuty',
  'reports.controller.ts': 'crmBookings',
  'finance.controller.ts': 'gstInvoices',
  'expenses.controller.ts': 'gstInvoices',
  'portal.controller.ts': 'customerPortal',
  'subscriptions.controller.ts': 'customerPortal',
  'external.controller.ts': 'apiWebhooks',
  'meta-connections.controller.ts': 'whatsappSms',
  'inspections.controller.ts': 'crmBookings',
  'asset-allocation.controller.ts': 'crmBookings',
  'campaigns.controller.ts': 'whatsappSms',
  'rewards.controller.ts': 'rewards',
};

const KNOWN_FEATURES = new Set([
  'crmBookings',
  'assetClasses10',
  'compliance',
  'rateCardsAvailability',
  'dispatchDriverDuty',
  'customerPortal',
  'onlinePayments',
  'gstInvoices',
  'eInvoiceEway',
  'whatsappSms',
  'apiWebhooks',
  'multiBranch',
  'customBranding',
  'sso',
  'dedicatedAccountManager',
  'rewards',
  'referrals',
]);

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, out);
    else if (entry.name.endsWith('.controller.ts')) out.push(full);
  }
  return out;
}

const root = path.resolve(process.cwd(), 'src');
const files = walk(root);
const byName = new Map(files.map((file) => [path.basename(file), file]));

describe('premium endpoint feature-gate coverage (S6)', () => {
  it('gates every premium controller at class level', () => {
    const missing: string[] = [];
    for (const [name, flag] of Object.entries(PREMIUM_CONTROLLERS)) {
      const file = byName.get(name);
      if (!file) {
        missing.push(`${name} (controller missing)`);
        continue;
      }
      const source = fs.readFileSync(file, 'utf8');
      const classHead = source.split('@Controller(')[0] ?? '';
      if (!new RegExp(`@RequireFeature\\(['"]${flag}['"]\\)`).test(classHead)) {
        missing.push(`${name} (expected ${flag})`);
      }
    }
    expect(missing).toEqual([]);
  });

  it('only uses known feature keys in decorators', () => {
    const unknown: string[] = [];
    for (const file of files) {
      const source = fs.readFileSync(file, 'utf8');
      for (const match of source.matchAll(/@RequireFeature\(['"]([^'"]+)['"]\)/g)) {
        if (!KNOWN_FEATURES.has(match[1])) unknown.push(`${path.basename(file)}: ${match[1]}`);
      }
    }
    expect(unknown).toEqual([]);
  });

  it('covers 100% of routes in each premium controller', () => {
    const report: Array<{ controller: string; feature: string; routes: number; covered: number }> = [];
    for (const [name, flag] of Object.entries(PREMIUM_CONTROLLERS)) {
      const source = fs.readFileSync(byName.get(name)!, 'utf8');
      const routes = (source.match(/@(Get|Post|Patch|Put|Delete)\(/g) ?? []).length;
      const classHead = source.split('@Controller(')[0] ?? '';
      const classGated = new RegExp(`@RequireFeature\\(['"]${flag}['"]\\)`).test(classHead);
      report.push({ controller: name, feature: flag, routes, covered: classGated ? routes : 0 });
    }
    expect(report.length).toBeGreaterThanOrEqual(18);
    expect(report.reduce((sum, row) => sum + row.routes, 0)).toBeGreaterThan(150);
    expect(report.filter((row) => row.covered !== row.routes)).toEqual([]);
  });
});
