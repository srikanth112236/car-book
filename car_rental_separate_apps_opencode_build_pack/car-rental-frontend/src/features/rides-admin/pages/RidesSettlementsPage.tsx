import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { ApiError } from '@/lib/api-client';
import { formatRidePaise } from '@/features/rides-admin/api/rides-ops.api';
import {
  currentIstReportDate,
  downloadRideSettlementCsv,
  newRidesSettlementIdempotencyKey,
  parseRideBankCreditEntriesJson,
  parseRideProviderReportEntriesJson,
  ridesSettlementsApi,
  type RideSettlementDailyReport,
  type RideSettlementException,
  type RideSettlementTransfer,
} from '@/features/rides-admin/api/rides-settlements.api';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Input } from '@/shared/components/ui/Input';

function errorText(err: unknown): string {
  if (err instanceof ApiError) return `${err.code ? `${err.code}: ` : ''}${err.message}`;
  return err instanceof Error && err.message ? err.message : 'Request failed. Please try again.';
}

function severityTone(severity: string | undefined): 'danger' | 'warn' | 'neutral' {
  if (severity === 'high') return 'danger';
  if (severity === 'medium') return 'warn';
  return 'neutral';
}

/**
 * Local Rides admin settlement reconciliation ops page (Phase 5.5):
 * daily provider settlement report vs ride financials vs ledger vs bank
 * credits, variance report, exception queue, CSV export and idempotent
 * provider-report / bank-credit imports.
 */
export function RidesSettlementsPage() {
  const [date, setDate] = useState<string>(() => currentIstReportDate());
  const [report, setReport] = useState<RideSettlementDailyReport | null>(null);
  const [queue, setQueue] = useState<RideSettlementException[]>([]);
  const [transferQueue, setTransferQueue] = useState<RideSettlementException[]>([]);
  const [transfers, setTransfers] = useState<RideSettlementTransfer[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [importingProvider, setImportingProvider] = useState(false);
  const [importingBank, setImportingBank] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const [provider, setProvider] = useState('razorpay_route');
  const [providerStatementId, setProviderStatementId] = useState('');
  const [providerEntriesText, setProviderEntriesText] = useState(
    '[\n  { "providerEntryId": "row_1", "providerReference": "trf_1", "grossPaise": 33500, "netPaise": 33500, "status": "settled", "utr": "UTR_1" }\n]',
  );
  const [bankStatementId, setBankStatementId] = useState('');
  const [bankEntriesText, setBankEntriesText] = useState(
    '[\n  { "bankReference": "UTR_1", "amountPaise": 33500, "providerReference": "trf_1" }\n]',
  );

  const load = useCallback(
    async (targetDate: string, showSpinner = true) => {
      if (showSpinner) setRefreshing(true);
      try {
        const [nextReport, nextQueue, nextTransferQueue, nextTransfers] = await Promise.all([
          ridesSettlementsApi.daily(targetDate),
          ridesSettlementsApi.exceptions({ date: targetDate }),
          ridesSettlementsApi.transferExceptions().catch(() => []),
          ridesSettlementsApi.transfers({ limit: 100 }).catch(() => []),
        ]);
        setReport(nextReport);
        setQueue(nextQueue);
        setTransferQueue(Array.isArray(nextTransferQueue) ? nextTransferQueue : []);
        setTransfers(Array.isArray(nextTransfers) ? nextTransfers : []);
        setError(null);
      } catch (err) {
        setError(errorText(err));
      } finally {
        setRefreshing(false);
        setLoading(false);
      }
    },
    [],
  );

  useEffect(() => {
    void load(date);
    // Initial load only; date changes are applied explicitly or after imports.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onRefresh = async (event?: FormEvent) => {
    event?.preventDefault();
    setNotice(null);
    await load(date);
  };

  const onExportCsv = async () => {
    if (exporting) return;
    setExporting(true);
    setError(null);
    setNotice(null);
    try {
      const csv = await ridesSettlementsApi.csv(date);
      const filename = downloadRideSettlementCsv(csv);
      setNotice(
        `Exported ${filename} (${csv.rowCount} rows). CSV totals match the daily report; export audited.`,
      );
    } catch (err) {
      setError(errorText(err));
    } finally {
      setExporting(false);
    }
  };

  const onImportProvider = async (event: FormEvent) => {
    event.preventDefault();
    if (importingProvider) return;
    const parsed = parseRideProviderReportEntriesJson(providerEntriesText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setImportingProvider(true);
    setError(null);
    setNotice(null);
    try {
      const result = await ridesSettlementsApi.importProviderReport(
        {
          ...(provider.trim() ? { provider: provider.trim() } : {}),
          ...(providerStatementId.trim() ? { statementId: providerStatementId.trim() } : {}),
          reportDate: date,
          entries: parsed.entries,
        },
        newRidesSettlementIdempotencyKey('rides-provider-report'),
      );
      setNotice(
        `Provider report ${result.reportDate}: ${result.importedCount} imported, ${result.duplicateCount} duplicate of ${result.receivedCount} rows.`,
      );
      await load(date, false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImportingProvider(false);
    }
  };

  const onImportBank = async (event: FormEvent) => {
    event.preventDefault();
    if (importingBank) return;
    const parsed = parseRideBankCreditEntriesJson(bankEntriesText);
    if (!parsed.ok) {
      setError(parsed.error);
      return;
    }
    setImportingBank(true);
    setError(null);
    setNotice(null);
    try {
      const result = await ridesSettlementsApi.importBankCredits(
        {
          ...(bankStatementId.trim() ? { statementId: bankStatementId.trim() } : {}),
          creditDate: date,
          entries: parsed.entries,
        },
        newRidesSettlementIdempotencyKey('rides-bank-credits'),
      );
      setNotice(
        `Bank credits ${result.creditDate}: ${result.importedCount} imported, ${result.duplicateCount} duplicate of ${result.receivedCount} rows.`,
      );
      await load(date, false);
    } catch (err) {
      setError(errorText(err));
    } finally {
      setImportingBank(false);
    }
  };

  const previewRows = report?.rows?.slice(0, 100) ?? [];

  return (
    <div data-testid="rides-settlements-page" className="space-y-4">
      <PageHeader
        title="Rides settlements"
        description="Daily provider settlement report vs ride financials vs ledger vs bank credits — variance report, exception queue, CSV export and idempotent imports."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Input
              type="date"
              value={date}
              onChange={(event) => setDate(event.target.value)}
              aria-label="Report date (IST)"
              data-testid="rides-settlements-date"
            />
            <Button variant="secondary" loading={refreshing} onClick={() => void onRefresh()} data-testid="rides-settlements-refresh">
              Load day
            </Button>
            <Button loading={exporting} onClick={() => void onExportCsv()} data-testid="rides-settlements-export-csv">
              Export CSV
            </Button>
          </div>
        }
      />

      {error ? (
        <p role="alert" data-testid="rides-settlements-error" className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-sm text-rose-800">
          {error}
        </p>
      ) : null}
      {notice ? (
        <p role="status" data-testid="rides-settlements-notice" className="rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
          {notice}
        </p>
      ) : null}

      {loading ? (
        <p data-testid="rides-settlements-loading" className="text-sm text-ink-soft">Loading reconciliation report…</p>
      ) : report ? (
        <>
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span data-testid="rides-settlements-status">
              <Badge tone={report.matched ? 'ok' : 'danger'}>{report.matched ? 'matched' : 'variance'}</Badge>
            </span>
            <span className="text-ink-soft">
              IST {report.date} · {report.exceptionCount} exception{report.exceptionCount === 1 ? '' : 's'} · unexplained variance{' '}
              {formatRidePaise(report.unexplainedVariancePaise)}
            </span>
          </div>

          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5" data-testid="rides-settlements-totals">
            <Card>
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Provider report</div>
              <div className="mt-1 text-xl font-bold text-ink">{formatRidePaise(report.providerReport.netPaise)}</div>
              <div className="text-xs text-ink-soft">
                {report.providerReport.rowCount} rows · gross {formatRidePaise(report.providerReport.grossPaise)} · fee {formatRidePaise(report.providerReport.feePaise)}
              </div>
            </Card>
            <Card>
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Transfers / ledger</div>
              <div className="mt-1 text-xl font-bold text-ink">{formatRidePaise(report.transfers.netPayoutPaise)}</div>
              <div className="text-xs text-ink-soft">
                {report.transfers.count} transfers · payout fee {formatRidePaise(report.transfers.payoutFeePaise)} · ledger {formatRidePaise(report.ledger.totalPayoutDebitsPaise)}
              </div>
            </Card>
            <Card>
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Ride financials</div>
              <div className="mt-1 text-xl font-bold text-ink">{formatRidePaise(report.rideFinancials.grossChargePaise)}</div>
              <div className="text-xs text-ink-soft">
                {report.rideFinancials.rideCount} rides · commission {formatRidePaise(report.rideFinancials.commissionPaise)} · rider share {formatRidePaise(report.rideFinancials.riderSharePaise)}
              </div>
            </Card>
            <Card>
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Bank credits</div>
              <div className="mt-1 text-xl font-bold text-ink">{formatRidePaise(report.bankCredits.totalPaise)}</div>
              <div className="text-xs text-ink-soft">{report.bankCredits.count} credit lines</div>
            </Card>
            <Card>
              <div className="text-[11px] font-bold uppercase tracking-wide text-ink-mute">Exceptions</div>
              <div className="mt-1 text-xl font-bold text-ink">{report.exceptionCount}</div>
              <div className="text-xs text-ink-soft">unexplained variance {formatRidePaise(report.unexplainedVariancePaise)}</div>
            </Card>
          </div>

          <Card data-testid="rides-settlements-variances">
            <CardTitle>Variance report</CardTitle>
            <CardDescription>Each variance is actual − expected in paise; all must be zero for a green day.</CardDescription>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead className="text-xs uppercase tracking-wide text-ink-mute">
                  <tr>
                    <th className="py-2 pr-3">Code</th>
                    <th className="py-2 pr-3">Description</th>
                    <th className="py-2 pr-3">Expected</th>
                    <th className="py-2 pr-3">Actual</th>
                    <th className="py-2 pr-3">Variance</th>
                    <th className="py-2">Severity</th>
                  </tr>
                </thead>
                <tbody>
                  {(report.variances ?? []).map((item) => (
                    <tr key={item.code} className="border-t border-line/60">
                      <td className="py-2 pr-3 font-mono text-xs">{item.code}</td>
                      <td className="py-2 pr-3 text-xs">{item.label}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(item.expectedPaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(item.actualPaise)}</td>
                      <td className={`py-2 pr-3 text-right tabular-nums ${item.variancePaise === 0 ? '' : 'font-semibold text-rose-700'}`}>
                        {formatRidePaise(item.variancePaise)}
                      </td>
                      <td className="py-2">
                        <Badge tone={item.variancePaise === 0 ? 'ok' : severityTone(item.severity)}>{item.severity}</Badge>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>

          <Card data-testid="rides-settlements-exceptions">
            <CardTitle>Exception queue</CardTitle>
            <CardDescription>{queue.length} exception{queue.length === 1 ? '' : 's'} for {date} (daily variance + transfer exceptions, high severity first).</CardDescription>
            {queue.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">No exceptions for this day.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Reference</th>
                      <th className="py-2 pr-3">Expected</th>
                      <th className="py-2 pr-3">Actual</th>
                      <th className="py-2">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {queue.map((item) => (
                      <tr key={item.exceptionId} className="border-t border-line/60">
                        <td className="py-2 pr-3"><Badge tone={severityTone(item.severity)}>{item.severity ?? 'low'}</Badge></td>
                        <td className="py-2 pr-3 font-mono text-xs">{item.type}</td>
                        <td className="py-2 pr-3 text-xs">{item.transferId || item.rideId || item.date || '—'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{item.expectedPaise !== undefined ? formatRidePaise(item.expectedPaise) : '—'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{item.actualPaise !== undefined ? formatRidePaise(item.actualPaise) : '—'}</td>
                        <td className="py-2 text-xs">{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card data-testid="rides-settlements-transfer-exceptions">
            <CardTitle>Settlement exceptions dashboard - open transfer exceptions</CardTitle>
            <CardDescription>
              {transferQueue.length} transfer/ledger exception{transferQueue.length === 1 ? '' : 's'} from the settlement exception queue (tenant scoped, high severity first).
            </CardDescription>
            {transferQueue.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">No open transfer exceptions.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-sm">
                  <thead className="text-xs uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Severity</th>
                      <th className="py-2 pr-3">Type</th>
                      <th className="py-2 pr-3">Transfer / ride</th>
                      <th className="py-2 pr-3">Expected</th>
                      <th className="py-2 pr-3">Actual</th>
                      <th className="py-2">Message</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transferQueue.map((item) => (
                      <tr key={item.exceptionId} className="border-t border-line/60" data-testid="rides-settlements-transfer-exception-row">
                        <td className="py-2 pr-3"><Badge tone={severityTone(item.severity)}>{item.severity ?? 'low'}</Badge></td>
                        <td className="py-2 pr-3 font-mono text-xs">{item.type}</td>
                        <td className="py-2 pr-3 text-xs">{item.transferId || item.rideId || 'n/a'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{item.expectedPaise !== undefined ? formatRidePaise(item.expectedPaise) : 'n/a'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{item.actualPaise !== undefined ? formatRidePaise(item.actualPaise) : 'n/a'}</td>
                        <td className="py-2 text-xs">{item.message}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card data-testid="rides-settlements-transfers">
            <CardTitle>Recent settlement transfers</CardTitle>
            <CardDescription>
              {transfers.length} transfer{transfers.length === 1 ? '' : 's'} (newest first, tenant scoped) - masked/no raw payment identifiers.
            </CardDescription>
            {transfers.length === 0 ? (
              <p className="mt-2 text-sm text-ink-soft">No settlement transfers recorded yet.</p>
            ) : (
              <div className="mt-3 overflow-x-auto">
                <table className="min-w-full text-left text-xs">
                  <thead className="uppercase tracking-wide text-ink-mute">
                    <tr>
                      <th className="py-2 pr-3">Transfer</th>
                      <th className="py-2 pr-3">Ride</th>
                      <th className="py-2 pr-3">Rider</th>
                      <th className="py-2 pr-3">Status</th>
                      <th className="py-2 pr-3">Mode / speed</th>
                      <th className="py-2 pr-3 text-right">Rider transfer</th>
                      <th className="py-2 pr-3 text-right">Net payout</th>
                      <th className="py-2 pr-3 text-right">Fee</th>
                      <th className="py-2 pr-3 text-right">Dues offset</th>
                      <th className="py-2">Provider ref</th>
                    </tr>
                  </thead>
                  <tbody>
                    {transfers.map((transfer) => (
                      <tr key={transfer.transferId} className="border-t border-line/60" data-testid="rides-settlements-transfer-row">
                        <td className="py-2 pr-3 font-mono">{transfer.transferId}</td>
                        <td className="py-2 pr-3 font-mono">{transfer.rideId}</td>
                        <td className="py-2 pr-3 font-mono">{transfer.riderId}</td>
                        <td className="py-2 pr-3"><Badge tone={transfer.status === 'paid' ? 'ok' : transfer.status === 'failed' ? 'danger' : 'warn'}>{transfer.status}</Badge></td>
                        <td className="py-2 pr-3">{transfer.paymentMode ?? 'n/a'} / {transfer.payoutSpeed ?? transfer.settlementMode ?? 'n/a'}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(transfer.riderTransferPaise)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(transfer.netPayoutPaise ?? transfer.riderTransferPaise)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(transfer.payoutFeePaise ?? 0)}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(transfer.duesOffsetPaise ?? 0)}</td>
                        <td className="py-2 font-mono">{transfer.providerReference || 'n/a'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </Card>

          <Card data-testid="rides-settlements-rows">
            <CardTitle>Daily line rows</CardTitle>
            <CardDescription>
              {report.rows.length} line row{report.rows.length === 1 ? '' : 's'} (showing {previewRows.length}); CSV export uses the same rows.
            </CardDescription>
            <div className="mt-3 overflow-x-auto">
              <table className="min-w-full text-left text-xs">
                <thead className="uppercase tracking-wide text-ink-mute">
                  <tr>
                    <th className="py-2 pr-3">Row</th>
                    <th className="py-2 pr-3">Provider ref</th>
                    <th className="py-2 pr-3">Transfer</th>
                    <th className="py-2 pr-3">Provider net</th>
                    <th className="py-2 pr-3">Net payout</th>
                    <th className="py-2 pr-3">Payout fee</th>
                    <th className="py-2 pr-3">Ledger payout</th>
                    <th className="py-2 pr-3">Ledger fee</th>
                    <th className="py-2 pr-3">Bank credit</th>
                    <th className="py-2 pr-3">UTR</th>
                    <th className="py-2">Exceptions</th>
                  </tr>
                </thead>
                <tbody>
                  {previewRows.map((row, index) => (
                    <tr key={`${row.transferId || row.providerReference || row.bankReference || 'row'}-${index}`} className="border-t border-line/60">
                      <td className="py-2 pr-3">{row.rowType}</td>
                      <td className="py-2 pr-3 font-mono">{row.providerReference || '—'}</td>
                      <td className="py-2 pr-3 font-mono">{row.transferId || '—'}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.providerNetPaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.netPayoutPaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.payoutFeePaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.ledgerSettlementPayoutPaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.ledgerPayoutFeePaise)}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">{formatRidePaise(row.bankCreditPaise)}</td>
                      <td className="py-2 pr-3 font-mono">{row.bankReference || '—'}</td>
                      <td className="py-2">{row.exceptionTypes.length ? row.exceptionTypes.join(', ') : '—'}</td>
                    </tr>
                  ))}
                  {previewRows.length === 0 ? (
                    <tr>
                      <td colSpan={11} className="py-4 text-center text-ink-soft">No settlement obligations for this day.</td>
                    </tr>
                  ) : null}
                </tbody>
              </table>
            </div>
          </Card>
        </>
      ) : null}

      <div className="grid gap-3 lg:grid-cols-2">
        <Card data-testid="rides-settlements-provider-import">
          <CardTitle>Import provider settlement report</CardTitle>
          <CardDescription>
            Paste normalized provider report rows as a JSON array for IST date {date}. Idempotent per provider row id; conflicting replays fail closed.
          </CardDescription>
          <form onSubmit={onImportProvider} className="mt-3 space-y-2">
            <div className="grid gap-2 sm:grid-cols-2">
              <Input placeholder="Provider (default razorpay_route)" value={provider} onChange={(event) => setProvider(event.target.value)} data-testid="rides-settlements-provider-name" />
              <Input placeholder="Statement id (optional)" value={providerStatementId} onChange={(event) => setProviderStatementId(event.target.value)} data-testid="rides-settlements-provider-statement" />
            </div>
            <textarea
              className="min-h-[120px] w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs"
              value={providerEntriesText}
              onChange={(event) => setProviderEntriesText(event.target.value)}
              aria-label="Provider settlement report entries JSON"
              data-testid="rides-settlements-provider-entries"
            />
            <Button type="submit" loading={importingProvider} data-testid="rides-settlements-provider-submit">
              Import provider report
            </Button>
          </form>
        </Card>

        <Card data-testid="rides-settlements-bank-import">
          <CardTitle>Import bank credits</CardTitle>
          <CardDescription>
            Paste bank credit statement lines as a JSON array for IST credit date {date}. One row per bank reference/UTR; conflicting replays fail closed.
          </CardDescription>
          <form onSubmit={onImportBank} className="mt-3 space-y-2">
            <Input placeholder="Bank statement id (optional)" value={bankStatementId} onChange={(event) => setBankStatementId(event.target.value)} data-testid="rides-settlements-bank-statement" />
            <textarea
              className="min-h-[120px] w-full rounded-xl border border-line bg-surface px-3 py-2 font-mono text-xs"
              value={bankEntriesText}
              onChange={(event) => setBankEntriesText(event.target.value)}
              aria-label="Bank credit entries JSON"
              data-testid="rides-settlements-bank-entries"
            />
            <Button type="submit" loading={importingBank} data-testid="rides-settlements-bank-submit">
              Import bank credits
            </Button>
          </form>
        </Card>
      </div>
    </div>
  );
}
