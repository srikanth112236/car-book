import { useEffect, useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { InfoHeader } from '@/shared/components/feedback/InfoHelp';
import {
  DataList,
  PageContainer,
  Section,
  StatusPill,
} from '@/shared/components/patterns';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Pagination } from '@/shared/components/data/Pagination';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { useToast } from '@/shared/components/feedback/Toast';

const AREA_WORDS: Record<string, string> = {
  booking: 'Booking',
  bookings: 'Booking',
  quote: 'Quote',
  invoice: 'Invoice',
  invoices: 'Invoice',
  payment: 'Payment',
  payments: 'Payment',
  customer: 'Customer',
  vehicle: 'Vehicle',
  driver: 'Driver',
  user: 'Team member',
  role: 'Role',
  branch: 'Branch',
  branchconfig: 'Branch settings',
  branchtransferrequest: 'Branch transfer',
  settings: 'Settings',
  subscription: 'Subscription',
  ticket: 'Support ticket',
  lead: 'Enquiry',
  webhook: 'Connected app',
  api_key: 'Access key',
  account: 'Business account',
  expense: 'Expense',
  contract: 'Contract',
  reward: 'Reward',
  promotion: 'Promotion',
  fuellog: 'Fuel record',
  maintenanceorder: 'Maintenance work',
  maintenanceplan: 'Maintenance plan',
  vehicleblock: 'Vehicle block',
  vehicleincident: 'Vehicle incident',
  projectsite: 'Project site',
  tyre: 'Tyre record',
  export_job: 'Data export',
  exportjob: 'Data export',
  refund_request: 'Refund request',
  refundrequest: 'Refund request',
  approval_request: 'Approval',
  inspection: 'Handover check',
  audit_log: 'Audit history',
  pilotuatsignoff: 'Pilot sign-off',
};

const ACTION_WORDS: Record<string, string> = {
  create: 'was created',
  created: 'was created',
  update: 'was updated',
  updated: 'was updated',
  delete: 'was removed',
  deleted: 'was removed',
  remove: 'was removed',
  cancel: 'was cancelled',
  cancelled: 'was cancelled',
  status_change: 'status changed',
  transition: 'status changed',
  force_assign: 'was assigned to a different vehicle',
  assign: 'was assigned',
  approve: 'was approved',
  approved: 'was approved',
  reject: 'was rejected',
  rejected: 'was rejected',
  refund: 'was refunded',
  refunded: 'was refunded',
  verify: 'was verified',
  verified: 'was verified',
  send: 'was sent',
  sent: 'was sent',
  publish: 'was published',
  login: 'signed in',
  logout: 'signed out',
  password_change: 'changed their password',
  invite: 'was invited',
  replay: 'was sent again',
  export: 'was exported',
  export_requested: 'was requested',
  requested: 'was requested',
  bulk_import: 'was imported',
  paid: 'was marked as paid',
  recorded: 'was recorded',
  complete: 'was completed',
  completed: 'was completed',
  block: 'was blocked',
  blocked: 'was blocked',
  unblock: 'was unblocked',
  unblocked: 'was unblocked',
  renew: 'was renewed',
  renewed: 'was renewed',
  signed: 'was signed',
  no_show: 'was marked as a no-show',
  config_updated: 'settings were updated',
  config_copied: 'settings were copied',
  records_transferred: 'records were moved',
  transfer_requested: 'transfer was requested',
  transfer_approved: 'transfer was approved',
  transfer_rejected: 'transfer was rejected',
  transfer_completed: 'transfer was completed',
  signoff: 'was completed',
  revoke: 'was withdrawn',
  revoked: 'was withdrawn',
  repaired: 'was repaired',
};

const FIELD_WORDS: Record<string, string> = {
  status: 'status',
  reason: 'reason',
  decision: 'decision',
  amount: 'amount',
  total: 'total',
  price: 'price',
  pickupat: 'pickup time',
  pickupDate: 'pickup date',
  dropoffat: 'return time',
  returnat: 'return time',
  returnDate: 'return date',
  startat: 'start time',
  endat: 'end time',
  km: 'distance',
  odometer: 'odometer reading',
  fuellevel: 'fuel level',
  name: 'name',
  email: 'email address',
  phone: 'phone number',
  notes: 'notes',
  note: 'note',
  discount: 'discount',
  tax: 'tax',
  paymentstatus: 'payment status',
  invoicestatus: 'invoice status',
  role: 'role',
  active: 'access',
  filename: 'document name',
  format: 'file type',
  size: 'file size',
  inspectionType: 'handover stage',
  selfApproved: 'approved own record',
  overrideReason: 'approval reason',
  requestedBy: 'requested by',
  repairedRows: 'repairs recorded',
};

const AREA_OPTIONS = [
  'booking',
  'invoice',
  'payment',
  'customer',
  'vehicle',
  'driver',
  'user',
  'role',
  'settings',
  'expense',
  'refund_request',
  'contract',
  'approval_request',
  'audit_log',
  'reward',
  'maintenanceorder',
  'vehicleblock',
  'ticket',
  'lead',
  'subscription',
];

const INTERNAL_KEYS = new Set(['_id', 'id', '__v', 'companyId', 'branchId', 'createdAt', 'updatedAt']);
const ID_KEYS = /(?:Id|Ids|_id)$/;

type AuditRow = {
  _id: string;
  actorId?: string;
  action?: string;
  entity?: string;
  entityId?: string;
  before?: Record<string, any>;
  after?: Record<string, any>;
  at?: string;
  createdAt?: string;
  hash?: string;
  legacyHash?: string;
  chainRepairedAt?: string;
};

function titleCase(value: string) {
  return value
    .replace(/[._-]+/g, ' ')
    .trim()
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

function describeArea(entity?: string) {
  if (!entity) return 'General';
  const key = String(entity).toLowerCase();
  return AREA_WORDS[key] ?? titleCase(String(entity));
}

function describeAction(action?: string, entity?: string) {
  if (!action) return 'Something was updated';
  if (action.startsWith('inspection.')) {
    const parts = action.split('.');
    const type = parts[1] === 'kyc' ? 'Customer documents' : parts[1] === 'pickup' ? 'Pickup handover' : 'Return handover';
    const decision = parts[2] === 'approved' ? 'was approved' : parts[2] === 'rejected' ? 'was declined' : 'was updated';
    return `${type} ${decision}`;
  }
  if (action.startsWith('approval.')) {
    const parts = action.split('.');
    const type = AREA_WORDS[parts[1] || ''] ?? titleCase(parts[1] || 'Approval');
    const decision = parts[2] === 'approved' ? 'was approved' : parts[2] === 'rejected' ? 'was declined' : 'was updated';
    return `${type} approval ${decision}`;
  }
  if (action === 'booking.qr_tokens.provisioned') {
    return 'Handover passes were provisioned for a booking';
  }
  if (action === 'booking.payment_summary.reconciled') {
    return 'Booking payment summary was reconciled';
  }
  if (action === 'booking.handover.legacy_recorded') {
    return 'Legacy handover was recorded';
  }
  if (action === 'booking.handover.test_cleanup') {
    return 'Test handover was removed';
  }
  const parts = String(action).split('.');
  const last = (parts[parts.length - 1] || '').toLowerCase();
  const head = (parts[0] || '').toLowerCase();
  const area = entity ? describeArea(entity) : AREA_WORDS[head] ?? titleCase(head);
  const verb = ACTION_WORDS[last] ?? ACTION_WORDS[parts.slice(1).join('_').toLowerCase()];
  if (['login', 'logout', 'password_change'].includes(last)) {
    return `A team member ${verb ?? ACTION_WORDS[last] ?? 'signed in'}`;
  }
  return `${area} ${verb ?? last.replace(/_/g, ' ')}`;
}

function fieldLabel(key: string) {
  return FIELD_WORDS[key.toLowerCase()] ?? FIELD_WORDS[key] ?? titleCase(key);
}

function formatValue(value: any, key: string) {
  if (value === undefined || value === null || value === '') return '—';
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  if (key.toLowerCase().endsWith('at') || key.toLowerCase().endsWith('date')) {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toLocaleString();
  }
  if (Array.isArray(value)) {
    const shown = value.slice(0, 4).map((entry) => (typeof entry === 'object' ? 'entry' : String(entry)));
    return `${shown.join(', ')}${value.length > 4 ? ` and ${value.length - 4} more` : ''}`;
  }
  if (typeof value === 'object') {
    const text = JSON.stringify(value);
    return text.length > 140 ? `${text.slice(0, 140)}…` : text;
  }
  return String(value);
}

function changedRows(row: AuditRow) {
  const before = row.before && typeof row.before === 'object' ? row.before : {};
  const after = row.after && typeof row.after === 'object' ? row.after : {};
  const keys = [...new Set([...Object.keys(before), ...Object.keys(after)])];
  return keys
    .filter((key) => !INTERNAL_KEYS.has(key) && !(ID_KEYS.test(key) && !FIELD_WORDS[key] && !FIELD_WORDS[key.toLowerCase()]))
    .map((key) => ({
      key,
      field: fieldLabel(key),
      before: formatValue(before[key], key),
      after: formatValue(after[key], key),
    }))
    .filter((entry) => entry.before !== entry.after)
    .slice(0, 40);
}

function relatedLink(row: AuditRow) {
  if (!row.entityId) return null;
  const id = encodeURIComponent(row.entityId);
  const entity = String(row.entity || '').toLowerCase();
  if (entity === 'booking' || entity === 'bookings') return `/admin/bookings/${id}`;
  if (entity === 'invoice' || entity === 'invoices') return `/admin/invoices/${id}`;
  if (entity === 'customer' || entity === 'customers') return `/admin/customers/${id}`;
  if (entity === 'vehicle' || entity === 'vehicles') return `/admin/vehicles/${id}`;
  if (entity === 'driver' || entity === 'drivers') return `/admin/drivers/${id}`;
  if (entity === 'payment' || entity === 'payments') return `/admin/payments/${id}`;
  if (entity === 'expense') return '/admin/finance/expenses';
  if (entity === 'refund_request') return '/admin/finance/revenue';
  if (entity === 'approval_request') return '/admin/approvals';
  return null;
}

export function TenantAuditLogsPage() {
  const toast = useToast();
  const { activeBranchId, activeBranchName } = useBranchStore();
  const [params, setParams] = useSearchParams();

  const page = Math.max(1, Number(params.get('page') || '1'));
  const search = params.get('search') || '';
  const entity = params.get('entity') || '';
  const actorId = params.get('actor') || '';
  const selectedId = params.get('entry') || '';
  const from = params.get('from') || '';
  const to = params.get('to') || '';

  const [searchInput, setSearchInput] = useState(search);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [verification, setVerification] = useState<{
    valid: boolean;
    checked: number;
    legacyGaps?: number;
    linkGaps?: number;
  } | null>(null);
  const [lastCheck, setLastCheck] = useState<{
    valid: boolean | null;
    checked?: number;
    checkedAt?: string;
    brokenAt?: string;
    reason?: string;
  } | null>(null);
  const [verifyError, setVerifyError] = useState<string | null>(null);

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

  useEffect(() => {
    let alive = true;
    void api<any>('/audit-logs/verify/status')
      .then((result) => {
        if (alive) setLastCheck(result);
      })
      .catch(() => undefined);
    return () => {
      alive = false;
    };
  }, []);

  const updateParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(params);
    for (const [key, value] of Object.entries(patch)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
  };

  const query = useMemo(() => {
    const q = new URLSearchParams({ page: String(page), limit: '50' });
    if (search) q.set('search', search);
    if (entity) q.set('entity', entity);
    if (actorId) q.set('actorId', actorId);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (activeBranchId && activeBranchId !== 'all') q.set('branchId', activeBranchId);
    return q.toString();
  }, [page, search, entity, actorId, from, to, activeBranchId]);

  const logs = useQuery({
    queryKey: ['tenant-audit-logs', page, search, entity, actorId, from, to, activeBranchId],
    queryFn: () => api<{ data: AuditRow[]; meta: any }>(`/audit-logs?${query}`),
  });

  const people = useQuery({
    queryKey: ['audit-people'],
    queryFn: async () => {
      const response = await api<any>('/users?page=1&limit=200');
      return Array.isArray(response) ? response : response?.data ?? [];
    },
  });

  const names = useMemo(() => {
    const map: Record<string, string> = {};
    for (const person of people.data ?? []) {
      if (person?._id) map[String(person._id)] = person.name || person.email || '';
    }
    return map;
  }, [people.data]);

  const rows = logs.data?.data ?? [];
  const meta = logs.data?.meta;
  const selected = rows.find((row) => row._id === selectedId);
  const changed = selected ? changedRows(selected) : [];
  const link = selected ? relatedLink(selected) : null;

  const who = (row: AuditRow) => {
    if (!row.actorId) return 'Automatic update';
    return names[String(row.actorId)] || 'A team member';
  };
  const when = (row: AuditRow) => {
    const value = row.at || row.createdAt;
    return value ? new Date(value).toLocaleString() : '—';
  };

  const verify = async () => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const result = await api<{
        valid: boolean;
        checked: number;
        brokenAt?: string;
        reason?: string;
        durationMs?: number;
      }>('/audit-logs/verify', { method: 'POST' });
      setVerification(result);
      setLastCheck({ ...result, checkedAt: new Date().toISOString() });
      toast(
        result.valid ? `Full chain verified: ${result.checked} entries.` : 'Audit chain check found a problem.',
        result.valid ? 'ok' : 'danger',
      );
    } catch (err: any) {
      setVerifyError(err?.message || 'We could not verify the audit chain.');
    } finally {
      setVerifying(false);
    }
  };

  const exportCsv = () => {
    const q = new URLSearchParams();
    if (search) q.set('search', search);
    if (entity) q.set('entity', entity);
    if (actorId) q.set('actorId', actorId);
    if (from) q.set('from', from);
    if (to) q.set('to', to);
    if (activeBranchId && activeBranchId !== 'all') q.set('branchId', activeBranchId);
    const base = (import.meta.env.VITE_API_URL ?? '/api/v1').replace(/\/$/, '');
    window.location.assign(`${base}/audit-logs/export?${q.toString()}`);
  };

  const downloadManifest = async () => {
    setVerifying(true);
    setVerifyError(null);
    try {
      const manifest = await api<Record<string, any>>('/audit-logs/manifests', {
        method: 'POST',
        body: { from: from || undefined, to: to || undefined },
      });
      const blob = new Blob([JSON.stringify(manifest, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = `audit-manifest-${new Date().toISOString().slice(0, 10)}.json`;
      anchor.click();
      URL.revokeObjectURL(url);
      toast('Integrity manifest created and downloaded.', 'ok');
    } catch (err: any) {
      setVerifyError(err?.message || 'We could not create the manifest.');
    } finally {
      setVerifying(false);
    }
  };

  return (
    <PageContainer wide>
      <InfoHeader
        title="History of changes"
        description="A plain-English record of who changed what, when, and on which record. Every entry is append-only."
        help={{
          title: 'History of changes — how it works',
          intro:
            'Wherever a business record changes, an entry is written here. Entries are append-only: they cannot be edited or deleted from the app.',
          sections: [
            { heading: 'What is recorded', body: 'The person, time, area, action and the business fields that changed. Internal identifiers and request noise are hidden.' },
            { heading: 'Approvals', body: 'Approval decisions appear here too, including the reason given for approving your own record.' },
            { heading: 'Integrity', body: 'Each audit entry carries a hash linked to the previous entry. Run full check verifies the complete chain; the app also runs a daily check.' },
            { heading: 'Export and manifest', body: 'Export the filtered history as CSV, or download a signed integrity manifest covering the selected period.' },
            { heading: 'Filters', body: 'Filter by area, person or date, or search business values and the action. Filters stay in the address bar so a view can be shared.' },
          ],
        }}
        actions={<StatusPill tone="neutral">Branch: {activeBranchName}</StatusPill>}
      />

      <Card className="p-3">
        <div className="flex flex-col gap-3 xl:flex-row xl:items-center xl:justify-between">
          <div className="flex w-full flex-wrap gap-2 xl:max-w-2xl">
            <Input
              type="search"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              placeholder="Search action, area or record"
              aria-label="Search history"
              className="min-w-[14rem] flex-1"
            />
            <Input
              type="date"
              value={from}
              onChange={(event) => updateParams({ from: event.target.value || null, page: '1', entry: null })}
              aria-label="From date"
              className="w-[10.5rem]"
            />
            <Input
              type="date"
              value={to}
              onChange={(event) => updateParams({ to: event.target.value || null, page: '1', entry: null })}
              aria-label="To date"
              className="w-[10.5rem]"
            />
            <select
              value={entity}
              onChange={(event) => updateParams({ entity: event.target.value || null, page: '1', entry: null })}
              className="h-10 max-w-full min-w-0 rounded-md border border-line bg-surface px-3 text-sm"
              aria-label="Filter by area"
            >
              <option value="">All areas</option>
              {AREA_OPTIONS.map((value) => (
                <option key={value} value={value}>
                  {describeArea(value)}
                </option>
              ))}
            </select>
            <select
              value={actorId}
              onChange={(event) => updateParams({ actor: event.target.value || null, page: '1', entry: null })}
              className="h-10 max-w-full min-w-0 rounded-md border border-line bg-surface px-3 text-sm"
              aria-label="Filter by person"
            >
              <option value="">Anyone</option>
              {(people.data ?? []).map((person: any) => (
                <option key={person._id} value={person._id}>
                  {person.name || person.email}
                </option>
              ))}
            </select>
            {(search || entity || actorId || from || to) && (
              <Button
                variant="secondary"
                onClick={() => updateParams({ search: null, entity: null, actor: null, from: null, to: null, page: '1', entry: null })}
              >
                Clear filters
              </Button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {(verification || lastCheck?.valid === true || lastCheck?.valid === false) && (
              <StatusPill
                tone={
                  verification
                    ? verification.valid
                      ? 'ok'
                      : 'danger'
                    : lastCheck?.valid
                      ? 'ok'
                      : 'danger'
                }
                dot
                title={
                  verification?.valid === false || lastCheck?.valid === false
                    ? 'At least one entry does not match its stored hash.'
                    : 'Every checked entry matches its stored hash and previous link.'
                }
              >
                {verification
                  ? verification.valid
                    ? `Integrity verified · ${verification.checked} entries`
                    : 'Audit chain needs attention'
                  : lastCheck?.valid === false
                    ? 'Last full check found a problem'
                    : `Last full check · ${lastCheck?.checked || 0} entries · ${lastCheck?.checkedAt ? new Date(lastCheck.checkedAt).toLocaleString() : 'completed'}`}
              </StatusPill>
            )}
            {verifyError && <span className="text-xs font-semibold text-danger">{verifyError}</span>}
            <Button variant="secondary" onClick={exportCsv}>
              Export CSV
            </Button>
            <Button variant="secondary" loading={verifying} onClick={() => void downloadManifest()}>
              Download manifest
            </Button>
            <Button variant="secondary" loading={verifying} onClick={() => void verify()}>
              Run full check
            </Button>
          </div>
        </div>
        {verification && !verification.valid && (
          <div className="mt-3 rounded-lg border border-danger/25 bg-danger/10 px-3 py-2 text-xs text-danger">
            At least one entry does not match its stored hash. The history is still readable. If this was not expected,
            export the affected entry and contact support.
          </div>
        )}
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,30rem)_minmax(0,1fr)]">
        <Card className="overflow-hidden !p-0">
          {logs.isLoading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 7 }).map((_, index) => (
                <Skeleton key={index} className="h-16 w-full" />
              ))}
            </div>
          ) : logs.error ? (
            <div className="p-4">
              <ErrorState error={logs.error} onRetry={() => void logs.refetch()} />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title={search || entity || actorId ? 'No changes match' : 'No changes recorded yet'}
                description={
                  search || entity || actorId
                    ? 'Clear the filters to see the full history.'
                    : 'Changes appear here as soon as your team updates a record.'
                }
                action={
                  (search || entity || actorId) && (
                    <Button
                      variant="secondary"
                      onClick={() => updateParams({ search: null, entity: null, actor: null, page: '1' })}
                    >
                      Clear filters
                    </Button>
                  )
                }
              />
            </div>
          ) : (
            <>
              <ul className="max-h-[calc(100vh-22rem)] divide-y divide-line overflow-y-auto" aria-label="Audit entries">
                {rows.map((row) => {
                  const active = row._id === selectedId;
                  return (
                    <li key={row._id}>
                      <button
                        type="button"
                        onClick={() => {
                          updateParams({ entry: row._id });
                          if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
                            setMobileOpen(true);
                          }
                        }}
                        aria-current={active ? 'true' : undefined}
                        className={`flex w-full flex-col gap-1 px-4 py-3 text-left transition-colors ${
                          active ? 'bg-brand-50' : 'hover:bg-brand-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <span className="text-xs font-semibold text-ink">{describeAction(row.action, row.entity)}</span>
                          <span className="shrink-0 text-[11px] text-ink-mute">{when(row)}</span>
                        </div>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-mute">
                          <span>{who(row)}</span>
                          <span aria-hidden="true">·</span>
                          <span>{describeArea(row.entity)}</span>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
              <div className="border-t border-line p-3">
                <Pagination meta={meta} onPage={(nextPage) => updateParams({ page: String(nextPage) })} />
              </div>
            </>
          )}
        </Card>

        <div className="hidden lg:sticky lg:top-4 lg:block lg:self-start">
          <AuditDetail
            row={selected}
            who={selected ? who(selected) : ''}
            when={selected ? when(selected) : ''}
            changed={changed}
            link={link}
            onClear={() => updateParams({ entry: null })}
          />
        </div>
      </div>

      <Drawer
        open={Boolean(selected) && mobileOpen}
        onClose={() => setMobileOpen(false)}
        title="Change detail"
        className="max-w-xl"
      >
        <AuditDetail
          row={selected}
          who={selected ? who(selected) : ''}
          when={selected ? when(selected) : ''}
          changed={changed}
          link={link}
          onClear={() => {
            setMobileOpen(false);
            updateParams({ entry: null });
          }}
        />
      </Drawer>
    </PageContainer>
  );
}

function AuditDetail({
  row,
  who,
  when,
  changed,
  link,
  onClear,
}: {
  row?: AuditRow;
  who: string;
  when: string;
  changed: Array<{ key: string; field: string; before: string; after: string }>;
  link: string | null;
  onClear: () => void;
}) {
  if (!row) {
    return (
      <Card className="flex min-h-[22rem] flex-col items-center justify-center gap-2 p-8 text-center">
        <h2 className="text-base font-bold text-ink">Choose a change</h2>
        <p className="max-w-sm text-sm text-ink-soft">
          Select an entry to see exactly what changed, who changed it and when.
        </p>
      </Card>
    );
  }

  return (
    <Card className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <span className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">
            {describeArea(row.entity)}
          </span>
          <h2 className="mt-1 text-lg font-bold text-ink">{describeAction(row.action, row.entity)}</h2>
          <p className="mt-1 text-sm text-ink-soft">
            {who} · {when}
          </p>
        </div>
        <Button variant="secondary" size="sm" onClick={onClear}>
          Clear
        </Button>
      </div>

      <Section title="Entry">
        <DataList
          columns={2}
          items={[
            { label: 'Who', value: who },
            { label: 'When', value: when },
            { label: 'Area', value: describeArea(row.entity) },
            { label: 'Action', value: row.action ? titleCase(row.action.replace(/\./g, ' ')) : 'Not recorded' },
            {
              label: 'Record',
              value: describeArea(row.entity),
              hint: link ? 'Open the record from the button below.' : undefined,
            },
            { label: 'Seal', value: row.hash ? 'Hash stored with this entry' : 'Legacy entry' },
            ...(row.legacyHash
              ? [
                  {
                    label: 'Migration',
                    value: 'Legacy hash preserved',
                    hint: row.chainRepairedAt
                      ? `Repaired ${new Date(row.chainRepairedAt).toLocaleString()}`
                      : 'Original hash retained after the audit repair.',
                  },
                ]
              : []),
          ]}
        />
        {link && (
          <Link
            to={link}
            className="mt-3 inline-flex min-h-10 items-center rounded-md border border-line px-3 text-sm font-semibold text-ink-soft hover:bg-brand-50"
          >
            Open related record
          </Link>
        )}
      </Section>

      <Section
        title="What changed"
        description="Only business fields are shown. Internal identifiers and request noise are hidden."
      >
        {changed.length === 0 ? (
          <p className="text-sm text-ink-soft">No field-level details were recorded for this entry.</p>
        ) : (
          <div className="overflow-hidden rounded-lg border border-line">
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 border-b border-line bg-brand-50/50 px-3 py-2 text-[10px] font-bold uppercase tracking-wider text-ink-mute sm:grid-cols-[minmax(8rem,14rem)_minmax(0,1fr)_minmax(0,1fr)]">
              <span>Field</span>
              <span className="hidden sm:block">Before</span>
              <span>After</span>
            </div>
            <div className="divide-y divide-line">
              {changed.map((entry) => (
                <div
                  key={entry.key}
                  className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)] gap-4 px-3 py-2.5 text-xs sm:grid-cols-[minmax(8rem,14rem)_minmax(0,1fr)_minmax(0,1fr)]"
                >
                  <span className="font-semibold text-ink">{entry.field}</span>
                  <span className="hidden break-words text-ink-mute sm:block">{entry.before}</span>
                  <span className="break-words text-ink">{entry.after}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </Section>
    </Card>
  );
}
