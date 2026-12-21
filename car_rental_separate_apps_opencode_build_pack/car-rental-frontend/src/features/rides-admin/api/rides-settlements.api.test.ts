import { beforeEach, describe, expect, it, vi } from 'vitest';

const apiMock = vi.fn();
vi.mock('@/lib/api-client', () => ({
  api: (...args: any[]) => apiMock(...args),
}));

import {
  currentIstReportDate,
  downloadRideSettlementCsv,
  newRidesSettlementIdempotencyKey,
  parseRideBankCreditEntriesJson,
  parseRideProviderReportEntriesJson,
  ridesSettlementsApi,
} from './rides-settlements.api';

describe('rides admin settlement reconciliation API + helpers (Phase 5.5)', () => {
  beforeEach(() => {
    apiMock.mockReset();
    apiMock.mockResolvedValue({});
  });

  it('calls daily report, exception queue and CSV endpoints with IST date query', async () => {
    await ridesSettlementsApi.transfers({ status: 'failed', riderId: 'rider_1', page: 1, limit: 50 });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rides/settlements?status=failed&riderId=rider_1&page=1&limit=50',
    );
    await ridesSettlementsApi.transferExceptions();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/exceptions');

    await ridesSettlementsApi.daily('2026-12-21');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/daily?date=2026-12-21');

    await ridesSettlementsApi.daily();
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/daily');

    await ridesSettlementsApi.exceptions({ date: '2026-12-21' });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rides/settlements/daily/exceptions?date=2026-12-21',
    );

    await ridesSettlementsApi.exceptions({ from: '2026-12-20', to: '2026-12-22' });
    expect(apiMock).toHaveBeenLastCalledWith(
      '/admin/rides/settlements/daily/exceptions?from=2026-12-20&to=2026-12-22',
    );

    await ridesSettlementsApi.csv('2026-12-21');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/daily/csv?date=2026-12-21');
  });

  it('posts provider report and bank credit imports with Idempotency-Key headers', async () => {
    const providerPayload = {
      provider: 'razorpay_route',
      statementId: 'stmt_1',
      reportDate: '2026-12-21',
      entries: [
        { providerEntryId: 'row_1', providerReference: 'trf_1', grossPaise: 33500, netPaise: 33500 },
      ],
    };
    await ridesSettlementsApi.importProviderReport(providerPayload, 'rides-provider-report-abc');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/provider-report', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-provider-report-abc' },
      body: providerPayload,
    });

    const bankPayload = {
      creditDate: '2026-12-21',
      entries: [{ bankReference: 'UTR_1', amountPaise: 33500, providerReference: 'trf_1' }],
    };
    await ridesSettlementsApi.importBankCredits(bankPayload, 'rides-bank-credits-xyz');
    expect(apiMock).toHaveBeenLastCalledWith('/admin/rides/settlements/bank-credits', {
      method: 'POST',
      headers: { 'Idempotency-Key': 'rides-bank-credits-xyz' },
      body: bankPayload,
    });
  });

  it('validates import JSON arrays and builds safe idempotency keys', () => {
    expect(
      parseRideProviderReportEntriesJson(
        '[{"providerEntryId":"row_1","providerReference":"trf_1","grossPaise":33500,"netPaise":33500}]',
      ),
    ).toEqual({
      ok: true,
      entries: [
        { providerEntryId: 'row_1', providerReference: 'trf_1', grossPaise: 33500, netPaise: 33500 },
      ],
    });
    expect(parseRideProviderReportEntriesJson('')).toEqual({
      ok: false,
      error: 'Provider report entries JSON is required',
    });
    expect(parseRideProviderReportEntriesJson('{')).toEqual({
      ok: false,
      error: 'Provider report entries must be valid JSON',
    });
    expect(parseRideProviderReportEntriesJson('{"a":1}')).toEqual({
      ok: false,
      error: 'Provider report entries must be a JSON array of objects',
    });
    expect(parseRideProviderReportEntriesJson('[1]')).toEqual({
      ok: false,
      error: 'Provider report entries must contain only JSON objects',
    });
    expect(
      parseRideBankCreditEntriesJson('[{"bankReference":"UTR_1","amountPaise":33500}]'),
    ).toEqual({
      ok: true,
      entries: [{ bankReference: 'UTR_1', amountPaise: 33500 }],
    });
    expect(parseRideBankCreditEntriesJson('[]')).toEqual({ ok: true, entries: [] });
    expect(newRidesSettlementIdempotencyKey()).toMatch(/^rides-settlement-.+/);
    expect(newRidesSettlementIdempotencyKey('rides-provider-report')).toMatch(
      /^rides-provider-report-.+/,
    );
  });

  it('derives the current IST report date and downloads fetched CSV content', () => {
    expect(currentIstReportDate(new Date('2026-12-21T18:29:59.000Z'))).toBe('2026-12-21');
    expect(currentIstReportDate(new Date('2026-12-21T18:30:00.000Z'))).toBe('2026-12-22');

    // Without a DOM document the helper safely returns the filename.
    expect(
      downloadRideSettlementCsv(
        {
          filename: 'rides-settlement-reconciliation-2026-12-21.csv',
          contentType: 'text/csv; charset=utf-8',
          date: '2026-12-21',
          rowCount: 1,
          csv: 'a,b\r\n1,2\r\n',
          totals: {},
        },
        undefined,
      ),
    ).toBe('rides-settlement-reconciliation-2026-12-21.csv');

    const created: any[] = [];
    const anchors: any[] = [];
    const doc: any = {
      body: { appendChild: vi.fn() },
      createElement: vi.fn(() => {
        const anchor = {
          style: {} as Record<string, string>,
          click: vi.fn(),
          remove: vi.fn(),
          href: '',
          download: '',
        };
        anchors.push(anchor);
        created.push(anchor);
        return anchor;
      }),
    };
    const originalCreate = URL.createObjectURL;
    const originalRevoke = URL.revokeObjectURL;
    const createSpy = vi.fn(() => 'blob:rides-csv');
    const revokeSpy = vi.fn();
    (URL as any).createObjectURL = createSpy;
    (URL as any).revokeObjectURL = revokeSpy;
    try {
      const filename = downloadRideSettlementCsv(
        {
          filename: 'rides-settlement-reconciliation-2026-12-21.csv',
          contentType: 'text/csv; charset=utf-8',
          date: '2026-12-21',
          rowCount: 2,
          csv: 'a,b\r\n1,2\r\n',
          totals: {},
        },
        doc,
      );
      expect(filename).toBe('rides-settlement-reconciliation-2026-12-21.csv');
      expect(createSpy).toHaveBeenCalledTimes(1);
      expect(doc.createElement).toHaveBeenCalledWith('a');
      expect(anchors[0]).toMatchObject({
        download: 'rides-settlement-reconciliation-2026-12-21.csv',
        href: 'blob:rides-csv',
      });
      expect(anchors[0].click).toHaveBeenCalledTimes(1);
      expect(anchors[0].remove).toHaveBeenCalledTimes(1);
      expect(revokeSpy).toHaveBeenCalledWith('blob:rides-csv');
    } finally {
      URL.createObjectURL = originalCreate;
      URL.revokeObjectURL = originalRevoke;
    }
  });
});
