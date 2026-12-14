import { Fragment, useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { fmtDateTime, inr } from '@/lib/format';
import { InfoHeader } from '@/shared/components/feedback/InfoHelp';
import {
  DataList,
  InlineError,
  PageContainer,
  Section,
  StatusPill,
} from '@/shared/components/patterns';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Modal } from '@/shared/components/ui/Modal';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Pagination } from '@/shared/components/data/Pagination';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';

type InboxStatus = 'pending' | 'decided' | 'all';
type InboxKind = 'handover' | 'kyc' | 'damage_claim' | 'refund' | 'credit_note' | 'expense';

type InboxItem = {
  id: string;
  kind: InboxKind;
  title: string;
  description?: string;
  amount?: number;
  status: 'pending' | 'approved' | 'rejected' | 'done' | 'failed' | 'cancelled';
  requestedById?: string;
  requestedByName?: string;
  requestedAt?: string;
  decidedAt?: string;
  ageHours?: number;
  slaHours?: number;
  overdue?: boolean;
  branchId?: string;
  bookingId?: string;
  bookingNumber?: string;
  customerName?: string;
  entityId?: string;
  entityLabel?: string;
  deepLink?: string;
  expenseRef?: string;
  inspectionType?: string;
  canApprove: boolean;
  canDecline: boolean;
  requiresReason: boolean;
  selfRequested: boolean;
};

type InboxMeta = {
  total: number;
  page: number;
  limit: number;
  pages: number;
  counts: { pending: number; byKind: Record<string, number> };
};

const KIND_WORDS: Record<InboxKind, string> = {
  handover: 'Handover',
  kyc: 'Customer documents',
  damage_claim: 'Damage claim',
  refund: 'Refund',
  credit_note: 'Credit note',
  expense: 'Expense',
};

const KIND_ORDER: InboxKind[] = ['handover', 'kyc', 'damage_claim', 'refund', 'credit_note', 'expense'];

const STATUS_STYLE: Record<
  InboxItem['status'],
  { label: string; tone: 'warn' | 'ok' | 'neutral' | 'danger' }
> = {
  pending: { label: 'Waiting for approval', tone: 'warn' },
  approved: { label: 'Approved', tone: 'ok' },
  done: { label: 'Done', tone: 'ok' },
  rejected: { label: 'Declined', tone: 'neutral' },
  failed: { label: 'Could not complete', tone: 'danger' },
  cancelled: { label: 'Cancelled', tone: 'neutral' },
};

function keyOf(item: InboxItem) {
  return `${item.kind}:${item.id}`;
}

function amountLabel(item: InboxItem) {
  const value = Number(item.amount || 0);
  return value > 0 ? inr(value) : 'No amount';
}

export function ApprovalsPage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeBranchId, activeBranchName, branches } = useBranchStore();
  const [params, setParams] = useSearchParams();

  const status = (params.get('status') as InboxStatus) || 'pending';
  const kind = (params.get('kind') as InboxKind | 'all') || 'all';
  const search = params.get('search') || '';
  const page = Math.max(1, Number(params.get('page') || '1'));
  const selectedKey = params.get('item') || '';
  const overdueOnly = params.get('overdue') === 'true';

  const [searchInput, setSearchInput] = useState(search);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [decision, setDecision] = useState<{ item: InboxItem; approve: boolean } | null>(null);
  const [bulkDecision, setBulkDecision] = useState<{ approve: boolean } | null>(null);
  const [selectedBulk, setSelectedBulk] = useState<Set<string>>(new Set());
  const [note, setNote] = useState('');
  const [noteError, setNoteError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const next = searchInput.trim();
      if (next === search) return;
      const nextParams = new URLSearchParams(params);
      if (next) nextParams.set('search', next);
      else nextParams.delete('search');
      nextParams.set('page', '1');
      setParams(nextParams, { replace: true });
    }, 300);
    return () => window.clearTimeout(timer);
  }, [searchInput, search, params, setParams]);

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  useEffect(() => {
    setSelectedBulk(new Set());
  }, [status, kind, search, page, activeBranchId, overdueOnly]);

  const query = useMemo(() => {
    const q = new URLSearchParams({ status, page: String(page), limit: '25' });
    if (kind !== 'all') q.set('kind', kind);
    if (search) q.set('search', search);
    if (overdueOnly) q.set('overdue', 'true');
    if (activeBranchId && activeBranchId !== 'all') q.set('branchId', activeBranchId);
    return q.toString();
  }, [status, page, kind, search, overdueOnly, activeBranchId]);

  const list = useQuery({
    queryKey: ['approvals-inbox', status, kind, search, overdueOnly, page, activeBranchId],
    queryFn: () => api<{ data: InboxItem[]; meta: InboxMeta }>(`/approvals/inbox?${query}`),
  });

  const items = list.data?.data ?? [];
  const meta = list.data?.meta;
  const counts = meta?.counts ?? { pending: 0, byKind: {} };
  const groupedItems = useMemo(() => {
    if (status !== 'decided') return [{ key: 'all', label: null as string | null, rows: items }];
    const groups = new Map<string, InboxItem[]>();
    for (const item of items) {
      const date = item.decidedAt ? new Date(item.decidedAt) : item.requestedAt ? new Date(item.requestedAt) : new Date(0);
      const key = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      const list = groups.get(key) || [];
      list.push(item);
      groups.set(key, list);
    }
    return [...groups.entries()]
      .sort(([a], [b]) => (a < b ? 1 : -1))
      .map(([key, rows]) => {
        const source = rows[0]?.decidedAt || rows[0]?.requestedAt;
        return {
          key,
          label: source
            ? new Date(source).toLocaleDateString(undefined, { month: 'long', year: 'numeric' })
            : 'Undated',
          rows,
        };
      });
  }, [items, status]);
  const selected = items.find((item) => keyOf(item) === selectedKey);
  const branchName = branches.find((branch) => branch.id === selected?.branchId)?.name;

  const openDecision = (item: InboxItem, approve: boolean) => {
    setDecision({ item, approve });
    setNote('');
    setNoteError(null);
    setSubmitError(null);
  };

  const closeDecision = () => {
    if (busy) return;
    setDecision(null);
    setNote('');
    setNoteError(null);
    setSubmitError(null);
  };

  const submitDecision = async () => {
    if (!decision) return;
    const trimmed = note.trim();
    if (!decision.approve && trimmed.length < 5) {
      setNoteError('Write at least 5 characters so the decision can be audited.');
      return;
    }
    if (decision.approve && decision.item.requiresReason && trimmed.length < 5) {
      setNoteError('Enter the reason for approving your own record.');
      return;
    }
    setNoteError(null);
    setSubmitError(null);
    setBusy(true);
    try {
      await api(`/approvals/inbox/${decision.item.kind}/${decision.item.id}/${decision.approve ? 'approve' : 'reject'}`, {
        method: 'POST',
        body: { note: trimmed || undefined },
      });
      toast(decision.approve ? 'Approved.' : 'Declined.', 'ok');
      setDecision(null);
      setNote('');
      updateParams({ item: null });
      await queryClient.invalidateQueries({ queryKey: ['approvals-inbox'] });
      window.dispatchEvent(new Event('wh-approvals-change'));
    } catch (err: any) {
      setSubmitError(err?.message || 'We could not save your decision.');
    } finally {
      setBusy(false);
    }
  };

  const submitBulk = async () => {
    if (!bulkDecision || selectedBulk.size === 0) return;
    const trimmed = note.trim();
    const selectedItems = items.filter((item) => selectedBulk.has(keyOf(item)));
    const needsReason = selectedItems.some((item) => item.requiresReason);
    if (!bulkDecision.approve && trimmed.length < 5) {
      setNoteError('Write at least 5 characters so the decisions can be audited.');
      return;
    }
    if (bulkDecision.approve && needsReason && trimmed.length < 5) {
      setNoteError('One or more selected records were submitted by you. Enter the reason for approving them.');
      return;
    }
    setNoteError(null);
    setSubmitError(null);
    setBusy(true);
    try {
      const items = [...selectedBulk].map((key) => {
        const [kind, ...rest] = key.split(':');
        return { kind, id: rest.join(':') };
      });
      const result = await api<{ results: Array<{ ok: boolean; message?: string }> }>('/approvals/inbox/bulk', {
        method: 'POST',
        body: { items, approve: bulkDecision.approve, note: trimmed || undefined },
      });
      const failed = result.results.filter((row) => !row.ok);
      toast(
        failed.length
          ? `${result.results.length - failed.length} decided, ${failed.length} could not be decided.`
          : `${result.results.length} request${result.results.length === 1 ? '' : 's'} decided.`,
        failed.length ? 'danger' : 'ok',
      );
      setBulkDecision(null);
      setSelectedBulk(new Set());
      setNote('');
      updateParams({ item: null });
      await queryClient.invalidateQueries({ queryKey: ['approvals-inbox'] });
      window.dispatchEvent(new Event('wh-approvals-change'));
    } catch (err: any) {
      setSubmitError(err?.message || 'We could not save the decisions.');
    } finally {
      setBusy(false);
    }
  };

  const selectedItem = selected;

  return (
    <PageContainer wide>
      <InfoHeader
        title="Approvals inbox"
        description="Every request that needs a second person, in one place. Decide it here or open the record for the full context."
        help={{
          title: 'Approvals inbox — how it works',
          intro:
            'The inbox gathers requests raised by your team: handovers, customer documents, damage claims, refunds, credit notes and expenses. It only shows the types your role can decide.',
          sections: [
            { heading: 'Waiting for approval', body: 'Nothing takes effect until a second person decides it. The requester cannot approve their own refund or credit note.' },
            { heading: 'Handovers and documents', body: 'A team member submits the record; another approves it. The owner can approve their own record only with a written reason, which is stored in the audit history.' },
            { heading: 'Money requests', body: 'Refunds and credit notes show the amount and the reason raised. Declining asks for a short reason.' },
            { heading: 'Expenses', body: 'Expenses submitted for audit appear here. Approve them, or decline with a reason so a corrected expense can be logged.' },
          ],
        }}
        actions={<StatusPill tone="neutral">Branch: {activeBranchName}</StatusPill>}
      />

      <Card className="grid divide-y divide-line !p-0 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <div className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Waiting now</div>
          <div className="mt-1 text-2xl font-bold text-ink">{counts.pending}</div>
          <div className="text-xs text-ink-soft">Requests that need a decision</div>
        </div>
        <div className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Handovers and documents</div>
          <div className="mt-1 text-2xl font-bold text-ink">
            {(counts.byKind.handover || 0) + (counts.byKind.kyc || 0)}
          </div>
          <div className="text-xs text-ink-soft">Pickup, return and customer documents</div>
        </div>
        <div className="p-4">
          <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Money requests</div>
          <div className="mt-1 text-2xl font-bold text-ink">
            {(counts.byKind.refund || 0) +
              (counts.byKind.credit_note || 0) +
              (counts.byKind.expense || 0) +
              (counts.byKind.damage_claim || 0)}
          </div>
          <div className="text-xs text-ink-soft">Refunds, credit notes, expenses and damage claims</div>
        </div>
      </Card>

      <Card className="p-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: 'pending' as const, label: `Waiting (${counts.pending})` },
              { key: 'decided' as const, label: 'Decided' },
              { key: 'all' as const, label: 'All' },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => updateParams({ status: tab.key === 'pending' ? null : tab.key, page: '1', item: null })}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                  status === tab.key ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink-soft hover:bg-brand-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
            <button
              type="button"
              onClick={() => updateParams({ overdue: overdueOnly ? null : 'true', page: '1', item: null })}
              className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                overdueOnly ? 'bg-warn text-white' : 'bg-warn/10 text-warn hover:bg-warn/20'
              }`}
            >
              Overdue
            </button>
          </div>
          <div className="flex w-full gap-2 xl:max-w-md">
            <Input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search request, booking, customer or person"
              aria-label="Search approvals"
            />
            {searchInput && (
              <Button variant="secondary" onClick={() => setSearchInput('')}>
                Clear
              </Button>
            )}
          </div>
        </div>

        <div className="mt-3 flex flex-wrap gap-1.5 border-t border-line pt-3">
          <button
            type="button"
            onClick={() => updateParams({ kind: null, page: '1', item: null })}
            className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
              kind === 'all' ? 'bg-ink text-white' : 'bg-brand-50 text-ink-soft hover:bg-brand-100'
            }`}
          >
            All types
          </button>
          {KIND_ORDER.map((value) => (
            <button
              key={value}
              type="button"
              onClick={() => updateParams({ kind: value, page: '1', item: null })}
              className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                kind === value ? 'bg-ink text-white' : 'bg-brand-50 text-ink-soft hover:bg-brand-100'
              }`}
            >
              {KIND_WORDS[value]}
              {status === 'pending' && counts.byKind[value] ? ` (${counts.byKind[value]})` : ''}
            </button>
          ))}
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,28rem)_minmax(0,1fr)]">
        <Card className="overflow-hidden !p-0">
          {list.isLoading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-24 w-full" />
              ))}
            </div>
          ) : list.error ? (
            <div className="p-4">
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            </div>
          ) : items.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title={search || kind !== 'all' ? 'No approvals match' : status === 'pending' ? 'Nothing is waiting' : 'No decisions yet'}
                description={
                  search || kind !== 'all'
                    ? 'Clear the search or type filter to see the inbox again.'
                    : status === 'pending'
                      ? 'New requests will appear here as soon as a team member submits them.'
                      : 'Decisions you and your team make will appear here.'
                }
                action={
                  (search || kind !== 'all') && (
                    <Button variant="secondary" onClick={() => updateParams({ search: null, kind: null, overdue: null, page: '1' })}>
                      Clear filters
                    </Button>
                  )
                }
              />
            </div>
          ) : (
            <>
              <ul className="max-h-[calc(100vh-24rem)] divide-y divide-line overflow-y-auto" aria-label="Approval requests">
                {groupedItems.map((group) => (
                  <Fragment key={group.key}>
                    {group.label && (
                      <li className="sticky top-0 z-10 bg-brand-50/95 px-4 py-2 text-[10px] font-bold uppercase tracking-wider text-ink-mute backdrop-blur">
                        {group.label}
                      </li>
                    )}
                    {group.rows.map((item) => {
                      const selectedRow = keyOf(item) === selectedKey;
                      const state = STATUS_STYLE[item.status];
                  return (
                    <li key={keyOf(item)} className="flex items-stretch">
                      {item.status === 'pending' && (
                        <label className="flex w-9 shrink-0 items-center justify-center border-r border-line/60">
                          <input
                            type="checkbox"
                            aria-label={`Select ${item.title}`}
                            checked={selectedBulk.has(keyOf(item))}
                            onChange={(event) => {
                              const next = new Set(selectedBulk);
                              if (event.target.checked) next.add(keyOf(item));
                              else next.delete(keyOf(item));
                              setSelectedBulk(next);
                            }}
                          />
                        </label>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          updateParams({ item: keyOf(item) });
                          if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
                            setMobileOpen(true);
                          }
                        }}
                        aria-current={selectedRow ? 'true' : undefined}
                        className={`flex min-w-0 flex-1 flex-col gap-2 px-4 py-3 text-left transition-colors ${
                          selectedRow ? 'bg-brand-50' : 'hover:bg-brand-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
                            {KIND_WORDS[item.kind]}
                          </span>
                          <div className="flex items-center gap-1.5">
                            {item.overdue && (
                              <StatusPill tone="danger" dot>
                                Overdue
                              </StatusPill>
                            )}
                            <StatusPill tone={state.tone} dot>
                              {state.label}
                            </StatusPill>
                          </div>
                        </div>
                        <div className="min-w-0">
                          <div className="truncate text-sm font-semibold text-ink">{item.title}</div>
                          {item.bookingNumber && (
                            <div className="truncate text-[11px] text-ink-mute">
                              {item.bookingNumber}
                              {item.customerName ? ` · ${item.customerName}` : ''}
                            </div>
                          )}
                        </div>
                        <div className="flex items-end justify-between gap-3">
                          <span className="truncate text-[11px] text-ink-soft">
                            {item.requestedByName || 'A team member'}
                            {item.requestedAt ? ` · ${fmtDateTime(item.requestedAt)}` : ''}
                          </span>
                          <span className="shrink-0 text-xs font-bold text-ink">
                            {Number(item.amount || 0) > 0 ? inr(Number(item.amount)) : ''}
                          </span>
                        </div>
                      </button>
                    </li>
                  );
                })}
                  </Fragment>
                ))}
              </ul>
              {selectedBulk.size > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-brand-50/60 px-3 py-2">
                  <span className="text-xs font-semibold text-ink-soft">
                    {selectedBulk.size} selected
                  </span>
                  <div className="flex gap-2">
                    <Button
                      size="sm"
                      onClick={() => {
                        setBulkDecision({ approve: true });
                        setNote('');
                        setNoteError(null);
                        setSubmitError(null);
                      }}
                    >
                      Approve selected
                    </Button>
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        setBulkDecision({ approve: false });
                        setNote('');
                        setNoteError(null);
                        setSubmitError(null);
                      }}
                    >
                      Decline selected
                    </Button>
                  </div>
                </div>
              )}
              <div className="border-t border-line p-3">
                {meta && (
                  <Pagination meta={meta} onPage={(nextPage) => updateParams({ page: String(nextPage) })} />
                )}
              </div>
            </>
          )}
        </Card>

        <div className="hidden lg:sticky lg:top-4 lg:block lg:self-start">
          <ApprovalDetail
            item={selectedItem}
            branchName={branchName}
            onApprove={() => selectedItem && openDecision(selectedItem, true)}
            onDecline={() => selectedItem && openDecision(selectedItem, false)}
            onClear={() => updateParams({ item: null })}
          />
        </div>
      </div>

      <Drawer
        open={Boolean(selectedItem) && mobileOpen}
        onClose={() => setMobileOpen(false)}
        title="Approval request"
        className="max-w-xl"
      >
        <ApprovalDetail
          item={selectedItem}
          branchName={branchName}
          onApprove={() => selectedItem && openDecision(selectedItem, true)}
          onDecline={() => selectedItem && openDecision(selectedItem, false)}
          onClear={() => {
            setMobileOpen(false);
            updateParams({ item: null });
          }}
        />
      </Drawer>

      <Modal
        open={Boolean(decision)}
        onClose={closeDecision}
        title={decision ? `${decision.approve ? 'Approve' : 'Decline'} ${decision.item.title}` : 'Decision'}
      >
        {decision && (
          <div className="space-y-4">
            <p className="text-sm text-ink-soft">
              {decision.approve
                ? 'This decision is recorded against your user and becomes part of the audit history.'
                : 'The requester will see that this was declined. A short reason is required.'}
            </p>
            {decision.approve && decision.item.requiresReason && (
              <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
                You are approving a record you submitted. The reason is stored permanently in the audit history.
              </div>
            )}
            <div>
              <label htmlFor="approval-note" className="field-label">
                {decision.approve ? 'Note (optional)' : 'Reason for declining'}
              </label>
              <Textarea
                id="approval-note"
                rows={3}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  if (noteError) setNoteError(null);
                }}
                placeholder={
                  decision.approve
                    ? 'Explain anything the team should know about this decision.'
                    : 'Explain what needs to change before this can be approved.'
                }
              />
              {noteError && <InlineError>{noteError}</InlineError>}
              {submitError && <InlineError>{submitError}</InlineError>}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={closeDecision} disabled={busy}>
                Cancel
              </Button>
              <Button
                onClick={() => void submitDecision()}
                loading={busy}
                className={decision.approve ? '' : 'bg-danger text-white hover:bg-danger/90'}
              >
                {decision.approve ? 'Approve' : 'Decline'}
              </Button>
            </div>
          </div>
        )}
      </Modal>

      <Modal
        open={Boolean(bulkDecision)}
        onClose={() => {
          if (!busy) setBulkDecision(null);
        }}
        title={
          bulkDecision
            ? `${bulkDecision.approve ? 'Approve' : 'Decline'} ${selectedBulk.size} request${selectedBulk.size === 1 ? '' : 's'}`
            : 'Bulk decision'
        }
      >
        {bulkDecision && (
          <div className="space-y-4">
            <p className="text-sm text-ink-soft">
              Each request is decided separately. Any request that cannot be decided is reported back and stays in the
              inbox.
            </p>
            <div>
              <label htmlFor="bulk-approval-note" className="field-label">
                {bulkDecision.approve ? 'Note (optional)' : 'Reason for declining'}
              </label>
              <Textarea
                id="bulk-approval-note"
                rows={3}
                value={note}
                onChange={(event) => {
                  setNote(event.target.value);
                  if (noteError) setNoteError(null);
                }}
                placeholder={
                  bulkDecision.approve
                    ? 'Explain anything the team should know about these decisions.'
                    : 'Explain what needs to change before these can be approved.'
                }
              />
              {noteError && <InlineError>{noteError}</InlineError>}
              {submitError && <InlineError>{submitError}</InlineError>}
            </div>
            <div className="flex flex-wrap justify-end gap-2">
              <Button variant="secondary" onClick={() => setBulkDecision(null)} disabled={busy}>
                Cancel
              </Button>
              <Button
                onClick={() => void submitBulk()}
                loading={busy}
                className={bulkDecision.approve ? '' : 'bg-danger text-white hover:bg-danger/90'}
              >
                {bulkDecision.approve ? 'Approve selected' : 'Decline selected'}
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </PageContainer>
  );
}

function ApprovalDetail({
  item,
  branchName,
  onApprove,
  onDecline,
  onClear,
}: {
  item?: InboxItem;
  branchName?: string;
  onApprove: () => void;
  onDecline: () => void;
  onClear: () => void;
}) {
  if (!item) {
    return (
      <Card className="flex min-h-[22rem] flex-col items-center justify-center gap-2 p-8 text-center">
        <h2 className="text-base font-bold text-ink">Choose a request</h2>
        <p className="max-w-sm text-sm text-ink-soft">
          Select a request from the inbox to see the amount, the person who raised it and the linked record.
        </p>
      </Card>
    );
  }

  const state = STATUS_STYLE[item.status];
  const pending = item.status === 'pending';
  const reference = item.entityLabel || item.expenseRef || item.bookingNumber || '—';

  return (
    <Card className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
              {KIND_WORDS[item.kind]}
            </span>
            <StatusPill tone={state.tone} dot>
              {state.label}
            </StatusPill>
          </div>
          <h2 className="mt-1 text-lg font-bold text-ink">{item.title}</h2>
          {item.description && <p className="mt-1 text-sm text-ink-soft">{item.description}</p>}
        </div>
        <Button variant="secondary" size="sm" onClick={onClear}>
          Clear
        </Button>
      </div>

      <Section title="Request details">
        <DataList
          columns={2}
          items={[
            { label: 'Requested by', value: item.requestedByName || 'A team member' },
            {
              label: 'Requested at',
              value: item.requestedAt ? fmtDateTime(item.requestedAt) : 'Not recorded',
            },
            { label: 'Amount', value: amountLabel(item) },
            { label: 'Branch', value: branchName || 'All branches' },
            { label: 'Booking', value: item.bookingNumber || 'Not linked' },
            { label: 'Reference', value: reference },
            {
              label: 'Waiting',
              value: item.overdue
                ? 'Overdue'
                : item.status === 'pending'
                  ? `${item.ageHours ?? 0}h of ${item.slaHours ?? 0}h`
                  : 'Decided',
            },
          ]}
        />
      </Section>

      {item.customerName && (
        <Section title="Customer">
          <p className="text-sm text-ink-soft">{item.customerName}</p>
        </Section>
      )}

      <Section title="Decision">
        {pending ? (
          <div className="space-y-3">
            {!item.canApprove && (
              <div className="rounded-lg border border-line bg-brand-50/50 p-3 text-xs text-ink-soft">
                {item.selfRequested
                  ? 'You raised this request. A different team member must decide it.'
                  : 'Your role cannot decide this type of request.'}
              </div>
            )}
            {item.requiresReason && item.canApprove && (
              <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
                This record was submitted by you. Approving it requires a written reason for the audit history.
              </div>
            )}
            <div className="flex flex-wrap gap-2">
              {item.canApprove && (
                <Button onClick={onApprove}>Approve</Button>
              )}
              {item.canDecline && (
                <Button variant="secondary" onClick={onDecline}>
                  Decline
                </Button>
              )}
              {item.deepLink && (
                <Link
                  to={item.deepLink}
                  className="inline-flex min-h-10 items-center rounded-md border border-line px-3 text-sm font-semibold text-ink-soft hover:bg-brand-50"
                >
                  Open linked record
                </Link>
              )}
            </div>
            {!item.canDecline && item.canApprove && (
              <p className="text-xs text-ink-mute">
                Decline is unavailable for this request. Open the linked record to correct it.
              </p>
            )}
            {item.kind === 'expense' && (
              <p className="text-xs text-ink-mute">
                Expired or incorrect expenses can be declined with a reason. A correction can then be logged as a new
                expense.
              </p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-3">
            <StatusPill tone={state.tone} dot>
              {state.label}
            </StatusPill>
            <span className="text-xs text-ink-mute">No further action is needed for this request.</span>
          </div>
        )}
      </Section>
    </Card>
  );
}
