import * as fs from 'fs';
import * as path from 'path';
import {
  RIDE_ADMIN_PERMISSIONS,
  RIDE_LEDGER_ENTRY_TYPES,
  RIDE_PAYMENT_MODES,
  RIDE_SETTLEMENT_MODES,
  RIDE_STATUSES,
  RIDES_FEATURE_FLAGS,
} from './ride-domain';

const ADR_DIR = path.resolve(process.cwd(), '..', 'docs', 'rides', 'adr');

const REQUIRED_ADRS: Array<{ file: string; mustContain: string[] }> = [
  { file: 'README.md', mustContain: ['ADR-0001', 'ADR-0007'] },
  {
    file: 'ADR-0001-local-ride-scope.md',
    mustContain: ['local, on-demand, intra-city passenger rides only', 'BIKE', 'AUTO', 'CAB_MINI', 'CAB_PRIME', 'CAB_SUV', 'marketplace/rides'],
  },
  {
    file: 'ADR-0002-paise-money-convention.md',
    mustContain: ['integer paise', 'floor((basePaise * rateBps + 5000) / 10000)', 'toPaise', 'toRupees'],
  },
  {
    file: 'ADR-0003-commission-base.md',
    mustContain: ['15% (1500 bps)', '12% (1200 bps)', '10% (1000 bps)', 'Rs 1,820', 'Rs 343', 'additive'],
  },
  {
    file: 'ADR-0004-ride-state-machine.md',
    mustContain: ['closed', 'Active assignment statuses', 'Assignment-releasing statuses'],
  },
  {
    file: 'ADR-0005-payment-ledger-and-settlement-flow.md',
    mustContain: ['40%', 'online_only', 'reversal', 'settlement_payout', 'cash_collected'],
  },
  {
    file: 'ADR-0006-razorpay-route-dependency.md',
    mustContain: ['RIDES_CASH_MODE_ENABLED', 'RIDES_ROUTE_ELIGIBILITY_REF', 'route_split', 'prepaid_direct'],
  },
  {
    file: 'ADR-0007-feature-flags-and-rollout-gates.md',
    mustContain: ['RIDES_ENABLED', 'RIDES_PASS_ENABLED', 'customerBearer', 'riderBearer', 'webhookSignature'],
  },
];

function readAdr(file: string): string {
  return fs.readFileSync(path.join(ADR_DIR, file), 'utf8');
}

describe('local rides ADRs (Phase 0.2)', () => {
  it('has every required ADR with the standard sections', () => {
    expect(fs.existsSync(ADR_DIR)).toBe(true);
    for (const adr of REQUIRED_ADRS) {
      const full = path.join(ADR_DIR, adr.file);
      expect({ file: adr.file, exists: fs.existsSync(full) }).toEqual({ file: adr.file, exists: true });
      const content = fs.readFileSync(full, 'utf8');
      expect(content.length).toBeGreaterThan(200);
      if (adr.file !== 'README.md') {
        for (const section of ['Status:', '## Context', '## Decision', '## Consequences', '## Alternatives considered']) {
          expect({ file: adr.file, section, present: content.includes(section) }).toEqual({
            file: adr.file,
            section,
            present: true,
          });
        }
      }
    }
  });

  it('indexes all seven ADRs in the README', () => {
    const readme = readAdr('README.md');
    for (const adr of REQUIRED_ADRS.filter((a) => a.file !== 'README.md')) {
      expect({ file: adr.file, linked: readme.includes(`(${adr.file})`) }).toEqual({ file: adr.file, linked: true });
    }
  });

  it('keeps ADR facts in sync with locked code constants', () => {
    for (const adr of REQUIRED_ADRS) {
      const content = readAdr(adr.file);
      for (const needle of adr.mustContain) {
        expect({ file: adr.file, needle, present: content.includes(needle) }).toEqual({
          file: adr.file,
          needle,
          present: true,
        });
      }
    }
    const stateAdr = readAdr('ADR-0004-ride-state-machine.md');
    for (const status of RIDE_STATUSES) {
      expect({ adr: 'ADR-0004', status, present: stateAdr.includes(status) }).toEqual({
        adr: 'ADR-0004',
        status,
        present: true,
      });
    }
    const ledgerAdr = readAdr('ADR-0005-payment-ledger-and-settlement-flow.md');
    for (const type of RIDE_LEDGER_ENTRY_TYPES) {
      expect({ adr: 'ADR-0005', type, present: ledgerAdr.includes(type) }).toEqual({
        adr: 'ADR-0005',
        type,
        present: true,
      });
    }
    for (const mode of RIDE_PAYMENT_MODES) {
      expect({ adr: 'ADR-0005', mode, present: ledgerAdr.includes(mode) }).toEqual({
        adr: 'ADR-0005',
        mode,
        present: true,
      });
    }
    const routeAdr = readAdr('ADR-0006-razorpay-route-dependency.md');
    for (const mode of RIDE_SETTLEMENT_MODES) {
      expect({ adr: 'ADR-0006', mode, present: routeAdr.includes(mode) }).toEqual({
        adr: 'ADR-0006',
        mode,
        present: true,
      });
    }
    const flagsAdr = readAdr('ADR-0007-feature-flags-and-rollout-gates.md');
    for (const flag of Object.values(RIDES_FEATURE_FLAGS)) {
      expect({ adr: 'ADR-0007', flag, present: flagsAdr.includes(flag) }).toEqual({
        adr: 'ADR-0007',
        flag,
        present: true,
      });
    }
    for (const permission of RIDE_ADMIN_PERMISSIONS) {
      expect({ adr: 'ADR-0007', permission, present: flagsAdr.includes(permission) }).toEqual({
        adr: 'ADR-0007',
        permission,
        present: true,
      });
    }
  });
});
