import { assetCostFor } from './reports.service';

describe('Asset P&L finance cost', () => {
  it('straight-line depreciates an owned asset over the reporting window', () => {
    const result = assetCostFor(
      {
        ownership: 'owned',
        financials: {
          financeType: 'owned',
          purchaseDate: '2025-01-01',
          purchasePrice: 1_000_000,
          residualValue: 100_000,
          usefulLifeYears: 5,
        },
      },
      { from: '2025-01-01', to: '2026-01-01' },
    );
    expect(result.financeType).toBe('owned');
    expect(result.depreciation).toBe(180000);
    expect(result.assetCost).toBe(180000);
  });

  it('uses EMI for loan-financed assets instead of double-counting depreciation', () => {
    const result = assetCostFor(
      {
        ownership: 'owned',
        financials: {
          financeType: 'loan',
          emiAmount: 20000,
          emiTenorMonths: 60,
          financeStart: '2025-01-01',
        },
      },
      { from: '2025-01-01', to: '2025-07-01' },
    );
    expect(result.financeType).toBe('loan');
    expect(result.emi).toBeGreaterThan(100000);
    expect(result.emi).toBeLessThan(120000);
    expect(result.depreciation).toBe(0);
  });

  it('uses lease rent for leased assets', () => {
    const result = assetCostFor(
      {
        ownership: 'leased',
        financials: {
          financeType: 'lease',
          leaseRent: 30000,
          leaseStart: '2025-01-01',
        },
      },
      { from: '2025-01-01', to: '2025-07-01' },
    );
    expect(result.financeType).toBe('lease');
    expect(result.lease).toBeGreaterThan(170000);
    expect(result.lease).toBeLessThan(185000);
    expect(result.assetCost).toBe(result.lease);
  });

  it('reports zero finance cost when no financials are configured', () => {
    const result = assetCostFor({ ownership: 'vendor' }, {});
    expect(result.assetCost).toBe(0);
  });
});
