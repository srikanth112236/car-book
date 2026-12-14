import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ExternalLink,
  FileText,
  History,
  Pencil,
  Plus,
  Search,
  Trash2,
} from 'lucide-react';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { FleetNote, FleetPageHeader } from '@/features/fleet/components/FleetHelp';
import {
  documentsApi,
  type ComplianceAsset,
  type ComplianceDocumentRow,
  type DocumentAssetType,
} from '@/features/fleet/api/documents.api';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { FileUpload } from '@/shared/components/ui/FileUpload';
import { Modal } from '@/shared/components/ui/Modal';
import { ConfirmDanger, StatusPill } from '@/shared/components/patterns';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { useToast } from '@/shared/components/feedback/Toast';
import { resolveMediaUrl } from '@/shared/lib/handover-db';
import { fmtDate } from '@/lib/format';

const VEHICLE_TYPES = [
  { value: 'rc', label: 'Registration certificate' },
  { value: 'insurance', label: 'Insurance' },
  { value: 'puc', label: 'Pollution certificate' },
  { value: 'fitness', label: 'Fitness certificate' },
  { value: 'permit_contract', label: 'Contract permit' },
  { value: 'permit_national', label: 'National permit' },
  { value: 'permit_road_move', label: 'Road-move permit' },
  { value: 'tax', label: 'Road tax' },
  { value: 'speed_governor', label: 'Speed governor' },
  { value: 'gps_device', label: 'GPS device' },
];

const DRIVER_TYPES = [
  { value: 'license', label: 'Driving licence' },
  { value: 'badge', label: 'Driver badge' },
  { value: 'medical', label: 'Medical fitness' },
  { value: 'police_verification', label: 'Police verification' },
  { value: 'aadhaar', label: 'Aadhaar' },
  { value: 'training', label: 'Training certificate' },
];

const PAGE_SIZE = 20;

type ExpiryState = 'expired' | 'expiring' | 'valid' | 'none';

function expiryState(value?: string): { state: ExpiryState; days: number | null; label: string } {
  if (!value) return { state: 'none', days: null, label: 'No expiry' };
  const time = new Date(value).getTime();
  if (!Number.isFinite(time)) return { state: 'none', days: null, label: 'No expiry' };
  const days = Math.ceil((time - Date.now()) / 86400000);
  if (days < 0) return { state: 'expired', days, label: `Expired ${Math.abs(days)}d ago` };
  if (days === 0) return { state: 'expiring', days, label: 'Expires today' };
  if (days <= 30) return { state: 'expiring', days, label: `${days}d left` };
  return { state: 'valid', days, label: `${days}d left` };
}

function statusTone(row: ComplianceDocumentRow): 'ok' | 'warn' | 'danger' | 'neutral' | 'info' {
  if (row.status === 'rejected') return 'danger';
  if (row.status === 'pending') return 'warn';
  if (row.status === 'verified') return 'ok';
  return 'neutral';
}

function urgency(row: ComplianceDocumentRow) {
  const expiry = expiryState(row.validTo);
  if (row.status === 'rejected') return 0;
  if (expiry.state === 'expired') return 1;
  if (row.status === 'pending') return 2;
  if (expiry.state === 'expiring') return 3;
  if (expiry.state === 'valid') return 4;
  return 5;
}

function defaultType(assetType: DocumentAssetType) {
  return assetType === 'driver' ? 'license' : 'rc';
}

function typeOptions(assetType: DocumentAssetType) {
  return assetType === 'driver' ? DRIVER_TYPES : VEHICLE_TYPES;
}

function fileLabel(fileRef?: string) {
  if (!fileRef) return '';
  return fileRef.split('/').filter(Boolean).pop() || fileRef;
}

export function DocumentsPage() {
  const can = useCan();
  const toast = useToast();
  const queryClient = useQueryClient();
  const { activeBranchId, activeBranchName } = useBranchStore();
  const [search, setSearch] = useState('');
  const [assetFilter, setAssetFilter] = useState<'all' | DocumentAssetType>('all');
  const [statusFilter, setStatusFilter] = useState('all');
  const [page, setPage] = useState(1);
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<ComplianceDocumentRow | null>(null);
  const [deleting, setDeleting] = useState<ComplianceDocumentRow | null>(null);
  const [historyFor, setHistoryFor] = useState<ComplianceDocumentRow | null>(null);
  const [assetType, setAssetType] = useState<DocumentAssetType>('vehicle');
  const [assetId, setAssetId] = useState('');
  const [docType, setDocType] = useState('rc');
  const [customDocType, setCustomDocType] = useState('');
  const [number, setNumber] = useState('');
  const [issuer, setIssuer] = useState('');
  const [validFrom, setValidFrom] = useState('');
  const [validTo, setValidTo] = useState('');
  const [fileRef, setFileRef] = useState('');
  const [notes, setNotes] = useState('');
  const [docStatus, setDocStatus] = useState<'pending' | 'verified' | 'rejected'>('pending');
  const [formError, setFormError] = useState('');

  const branchParam = activeBranchId !== 'all' ? activeBranchId : undefined;
  const documentsQuery = useQuery({
    queryKey: ['compliance-documents', branchParam],
    queryFn: () => documentsApi.list({ branchId: branchParam }),
  });
  const assetsQuery = useQuery({
    queryKey: ['compliance-assets', branchParam],
    queryFn: () => documentsApi.assets({ branchId: branchParam }),
  });

  const docs = documentsQuery.data ?? [];
  const assets = assetsQuery.data ?? { vehicles: [], drivers: [] };
  const canManageVehicle = can('vehicles.manage');
  const canManageDriver = can('drivers.manage');
  const canManageAny = canManageVehicle || canManageDriver;
  const canWrite = (type: DocumentAssetType) => (type === 'driver' ? canManageDriver : canManageVehicle);

  const refresh = async () => {
    await Promise.all([documentsQuery.refetch(), assetsQuery.refetch()]);
  };

  const createMutation = useMutation({
    mutationFn: (input: Parameters<typeof documentsApi.create>[0]) => documentsApi.create(input),
    onSuccess: async () => {
      toast('Paper added to the register.', 'ok');
      setFormOpen(false);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      await queryClient.invalidateQueries({ queryKey: ['drivers'] });
      await queryClient.invalidateQueries({ queryKey: ['compliance-summary'] });
    },
    onError: (error: any) => setFormError(error?.message || 'The paper could not be saved.'),
  });

  const reviseMutation = useMutation({
    mutationFn: ({ id, input }: { id: string; input: Parameters<typeof documentsApi.revise>[1] }) =>
      documentsApi.revise(id, input),
    onSuccess: async () => {
      toast('A new document version was saved.', 'ok');
      setFormOpen(false);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      await queryClient.invalidateQueries({ queryKey: ['drivers'] });
    },
    onError: (error: any) => setFormError(error?.message || 'The paper could not be updated.'),
  });

  const deleteMutation = useMutation({
    mutationFn: ({ id, reason }: { id: string; reason?: string }) => documentsApi.remove(id, reason),
    onSuccess: async () => {
      toast('Paper removed. The earlier version remains in history.', 'ok');
      setDeleting(null);
      await refresh();
      await queryClient.invalidateQueries({ queryKey: ['vehicles'] });
      await queryClient.invalidateQueries({ queryKey: ['drivers'] });
    },
    onError: (error: any) => toast(error?.message || 'The paper could not be removed.', 'danger'),
  });

  const historyQuery = useQuery({
    queryKey: ['compliance-document-history', historyFor?._id],
    queryFn: async () => {
      const rows = await documentsApi.list({
        assetType: historyFor?.assetType,
        branchId: branchParam,
        includeHistory: true,
      });
      return rows.filter(
        (row) =>
          row.assetType === historyFor?.assetType &&
          row.assetId === historyFor?.assetId &&
          row.docType === historyFor?.docType,
      );
    },
    enabled: Boolean(historyFor),
  });

  const summary = useMemo(() => {
    let expired = 0;
    let expiring = 0;
    let pending = 0;
    let rejected = 0;
    for (const row of docs) {
      const expiry = expiryState(row.validTo);
      if (expiry.state === 'expired') expired += 1;
      if (expiry.state === 'expiring') expiring += 1;
      if (row.status === 'pending') pending += 1;
      if (row.status === 'rejected') rejected += 1;
    }
    return { expired, expiring, pending, rejected };
  }, [docs]);

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return docs
      .filter((row) => assetFilter === 'all' || row.assetType === assetFilter)
      .filter((row) => {
        if (statusFilter === 'all') return true;
        const expiry = expiryState(row.validTo);
        if (statusFilter === 'expired') return expiry.state === 'expired';
        if (statusFilter === 'expiring') return expiry.state === 'expiring';
        if (statusFilter === 'valid') return expiry.state === 'valid';
        if (statusFilter === 'none') return expiry.state === 'none';
        if (statusFilter === 'pending') return row.status === 'pending';
        if (statusFilter === 'rejected') return row.status === 'rejected';
        return true;
      })
      .filter((row) => {
        if (!term) return true;
        return [
          row.assetLabel,
          row.assetMeta,
          row.docTypeLabel,
          row.number,
          row.issuer,
          row.notes,
        ]
          .filter(Boolean)
          .some((value) => String(value).toLowerCase().includes(term));
      })
      .sort((a, b) => {
        const urgencyDiff = urgency(a) - urgency(b);
        if (urgencyDiff) return urgencyDiff;
        const aDays = expiryState(a.validTo).days;
        const bDays = expiryState(b.validTo).days;
        if (aDays == null && bDays == null) return a.assetLabel.localeCompare(b.assetLabel);
        if (aDays == null) return 1;
        if (bDays == null) return -1;
        return aDays - bDays;
      });
  }, [assetFilter, docs, search, statusFilter]);

  useEffect(() => {
    setPage(1);
  }, [assetFilter, search, statusFilter]);

  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);
  const pageRows = filtered.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE);

  const openCreate = () => {
    const type: DocumentAssetType = canManageVehicle ? 'vehicle' : 'driver';
    setEditing(null);
    setAssetType(type);
    setAssetId('');
    setDocType(defaultType(type));
    setCustomDocType('');
    setNumber('');
    setIssuer('');
    setValidFrom('');
    setValidTo('');
    setFileRef('');
    setNotes('');
    setDocStatus('pending');
    setFormError('');
    setFormOpen(true);
  };

  const openEdit = (row: ComplianceDocumentRow) => {
    setEditing(row);
    setAssetType(row.assetType);
    setAssetId(row.assetId);
    const known = typeOptions(row.assetType).some((option) => option.value === row.docType);
    setDocType(known ? row.docType : 'custom');
    setCustomDocType(known ? '' : row.docType);
    setNumber(row.number || '');
    setIssuer(row.issuer || '');
    setValidFrom(row.validFrom ? row.validFrom.slice(0, 10) : '');
    setValidTo(row.validTo ? row.validTo.slice(0, 10) : '');
    setFileRef(row.fileRef || '');
    setNotes(row.notes || '');
    setDocStatus(
      row.status === 'verified' || row.status === 'rejected' ? row.status : 'pending',
    );
    setFormError('');
    setFormOpen(true);
  };

  const save = () => {
    setFormError('');
    const nextDocType = docType === 'custom' ? customDocType.trim() : docType;
    if (!assetId) {
      setFormError('Choose the vehicle or driver this paper belongs to.');
      return;
    }
    if (!nextDocType) {
      setFormError('Choose or enter the paper type.');
      return;
    }
    if (validFrom && validTo && new Date(validFrom) > new Date(validTo)) {
      setFormError('The start date cannot be after the expiry date.');
      return;
    }
    const input = {
      assetType,
      assetId,
      docType: nextDocType,
      number: number.trim() || undefined,
      issuer: issuer.trim() || undefined,
      validFrom: validFrom || undefined,
      validTo: validTo || undefined,
      fileRef: fileRef || undefined,
      notes: notes.trim() || undefined,
      status: docStatus,
      metadata: { source: 'documents-page' },
    };
    if (editing) reviseMutation.mutate({ id: editing._id, input });
    else createMutation.mutate(input);
  };

  const typeChoices = typeOptions(assetType);
  const assetChoices: ComplianceAsset[] =
    assetType === 'driver' ? assets.drivers : assets.vehicles;
  const canSaveType = canWrite(assetType);
  const saving = createMutation.isPending || reviseMutation.isPending;

  if (documentsQuery.isLoading) return <Skeleton className="h-48 w-full" />;
  if (documentsQuery.error) {
    return <ErrorState error={documentsQuery.error} onRetry={() => void documentsQuery.refetch()} />;
  }

  return (
    <div className="space-y-4">
      <FleetPageHeader
        title="Fleet papers"
        description={`Vehicle and driver documents for ${activeBranchName}, with file history and renewal status.`}
        help={{
          title: 'Fleet papers — how this register works',
          intro:
            'This is the single register for vehicle and driver papers. Every saved change creates a new version, keeps the earlier version in history and writes an audit entry.',
          sections: [
            {
              heading: 'Vehicle and driver papers',
              body: 'Switch between both asset types or view the full register. Expired and expiring papers are placed first.',
            },
            {
              heading: 'Files and manual entry',
              body: 'Upload a PDF or image for the paper. OCR is not enabled yet, so enter the number and expiry manually for now.',
            },
            {
              heading: 'Versions and removal',
              body: 'Editing creates a new version. Removing a paper soft-deletes the current version and retains the earlier history for audit.',
            },
            {
              heading: 'Access',
              body: 'Vehicle documents require vehicle management access. Driver documents require driver management access. Other roles can be given read-only document access.',
            },
          ],
        }}
        actions={
          canManageAny ? (
            <Button onClick={openCreate} className="gap-2">
              <Plus className="h-4 w-4" />
              Add paper
            </Button>
          ) : (
            <StatusPill tone="neutral">Read only</StatusPill>
          )
        }
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-lg border border-line bg-surface px-4 py-3 text-sm">
        <span className="font-semibold text-ink">{docs.length} active papers</span>
        {summary.expired > 0 && <span className="text-danger">{summary.expired} expired</span>}
        {summary.expiring > 0 && <span className="text-warn">{summary.expiring} expiring soon</span>}
        {summary.pending > 0 && <span className="text-ink-soft">{summary.pending} pending review</span>}
        {summary.rejected > 0 && <span className="text-danger">{summary.rejected} rejected</span>}
        <span className="ml-auto text-xs text-ink-mute">
          {assets.vehicles.length} vehicles · {assets.drivers.length} drivers
        </span>
      </div>

      <Card className="overflow-hidden">
        <div className="flex flex-col gap-3 border-b border-line p-4 lg:flex-row lg:items-center">
          <div className="relative min-w-0 flex-1">
            <Input
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search plate, driver, paper type, number or issuer"
              leftIcon={<Search className="h-4 w-4 text-ink-mute" />}
              aria-label="Search papers"
            />
          </div>
          <div className="grid grid-cols-2 gap-2 sm:flex">
            <div>
              <label className="sr-only" htmlFor="document-asset-filter">
                Asset type
              </label>
              <Select
                id="document-asset-filter"
                value={assetFilter}
                onChange={(value) => setAssetFilter(value as typeof assetFilter)}
                options={[
                  { value: 'all', label: 'All assets' },
                  { value: 'vehicle', label: 'Vehicles' },
                  { value: 'driver', label: 'Drivers' },
                ]}
              />
            </div>
            <div>
              <label className="sr-only" htmlFor="document-status-filter">
                Paper status
              </label>
              <Select
                id="document-status-filter"
                value={statusFilter}
                onChange={setStatusFilter}
                options={[
                  { value: 'all', label: 'All papers' },
                  { value: 'expired', label: 'Expired' },
                  { value: 'expiring', label: 'Expiring in 30 days' },
                  { value: 'valid', label: 'Valid' },
                  { value: 'none', label: 'No expiry' },
                  { value: 'pending', label: 'Pending review' },
                  { value: 'rejected', label: 'Rejected' },
                ]}
              />
            </div>
          </div>
          <span className="text-xs text-ink-mute">{filtered.length} shown</span>
        </div>

        {filtered.length === 0 ? (
          <div className="p-6">
            <EmptyState
              title={docs.length === 0 ? 'No papers in the register yet' : 'No papers match these filters'}
              description={
                docs.length === 0
                  ? 'Add the first vehicle or driver paper here. Files, numbers and expiry dates stay together.'
                  : 'Clear the search or change the filters to see other papers.'
              }
            />
          </div>
        ) : (
          <div className="divide-y divide-line">
            {pageRows.map((row) => {
              const expiry = expiryState(row.validTo);
              const writable = canWrite(row.assetType);
              const assetHref =
                row.assetType === 'vehicle'
                  ? `/admin/vehicles/${row.assetId}`
                  : `/admin/drivers/${row.assetId}`;
              return (
                <div
                  key={row._id}
                  className="grid gap-x-4 gap-y-2 px-4 py-2.5 text-sm hover:bg-brand-50/20 md:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)_140px_120px_auto] md:items-center"
                >
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <span className="rounded border border-line bg-brand-50/50 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-mute">
                        {row.assetType === 'vehicle' ? 'Vehicle' : 'Driver'}
                      </span>
                      <Link to={assetHref} className="truncate font-semibold text-brand-700 hover:underline">
                        {row.assetLabel}
                      </Link>
                    </div>
                    {row.assetMeta && <div className="truncate text-xs text-ink-mute">{row.assetMeta}</div>}
                  </div>

                  <div className="min-w-0">
                    <div className="truncate font-medium text-ink">{row.docTypeLabel}</div>
                    <div className="truncate text-xs text-ink-soft">
                      {[row.number, row.issuer].filter(Boolean).join(' · ') || 'No number recorded'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[10px] font-bold uppercase tracking-wide text-ink-mute md:hidden">Expiry</div>
                    <div className="flex items-center gap-2">
                      <span className="text-xs text-ink-soft">{fmtDate(row.validTo) || 'No expiry'}</span>
                      <StatusPill
                        tone={
                          row.status === 'rejected'
                            ? 'danger'
                            : expiry.state === 'expired'
                              ? 'danger'
                              : expiry.state === 'expiring'
                                ? 'warn'
                                : 'neutral'
                        }
                      >
                        {expiry.label}
                      </StatusPill>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <StatusPill tone={statusTone(row)}>
                      {row.status === 'pending'
                        ? 'Pending review'
                        : row.status === 'verified'
                          ? 'Verified'
                          : row.status === 'rejected'
                            ? 'Rejected'
                            : row.status}
                    </StatusPill>
                    <span className="text-[11px] text-ink-mute">v{row.version}</span>
                    {row.fileRef ? (
                      <a
                        href={resolveMediaUrl(row.fileRef)}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 text-xs font-semibold text-brand-700 hover:underline"
                        title={fileLabel(row.fileRef)}
                      >
                        File <ExternalLink className="h-3 w-3" />
                      </a>
                    ) : (
                      <span className="text-[11px] text-ink-mute">No file</span>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-1">
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => setHistoryFor(row)}
                      title="Version history"
                      aria-label={`History for ${row.assetLabel} ${row.docTypeLabel}`}
                      className="h-8 px-2"
                    >
                      <History className="h-3.5 w-3.5" />
                    </Button>
                    {writable && (
                      <>
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => openEdit(row)}
                          title="Edit paper"
                          aria-label={`Edit ${row.assetLabel} ${row.docTypeLabel}`}
                          className="h-8 px-2"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </Button>
                        <Button
                          size="sm"
                          variant="danger"
                          onClick={() => setDeleting(row)}
                          title="Remove paper"
                          aria-label={`Remove ${row.assetLabel} ${row.docTypeLabel}`}
                          className="h-8 px-2"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </Button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        )}
        {filtered.length > PAGE_SIZE && (
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-line px-4 py-3 text-xs text-ink-soft">
            <span>
              Showing {(safePage - 1) * PAGE_SIZE + 1}–
              {Math.min(safePage * PAGE_SIZE, filtered.length)} of {filtered.length}
            </span>
            <div className="flex items-center gap-2">
              <Button
                size="sm"
                variant="secondary"
                disabled={safePage <= 1}
                onClick={() => setPage((current) => Math.max(1, current - 1))}
              >
                Previous
              </Button>
              <span>
                Page {safePage} of {totalPages}
              </span>
              <Button
                size="sm"
                variant="secondary"
                disabled={safePage >= totalPages}
                onClick={() => setPage((current) => Math.min(totalPages, current + 1))}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </Card>

      <FleetNote>
        Files are stored privately and linked through the API. OCR is not enabled yet: the number, issuer and expiry
        fields are entered manually, and the future OCR layer can prefill them without changing this register.
      </FleetNote>

      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit paper' : 'Add paper'}
        wide
      >
        <div className="space-y-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label className="field-label" htmlFor="doc-asset-type">
                Asset type
              </label>
              <Select
                id="doc-asset-type"
                value={assetType}
                onChange={(value) => {
                  const next = value as DocumentAssetType;
                  setAssetType(next);
                  setAssetId('');
                  setDocType(defaultType(next));
                  setCustomDocType('');
                }}
                disabled={Boolean(editing)}
                options={[
                  ...(canManageVehicle ? [{ value: 'vehicle', label: 'Vehicle' }] : []),
                  ...(canManageDriver ? [{ value: 'driver', label: 'Driver' }] : []),
                ]}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-asset">
                Vehicle or driver
              </label>
              <Select
                id="doc-asset"
                value={assetId}
                onChange={setAssetId}
                disabled={Boolean(editing)}
                options={assetChoices.map((asset) => ({
                  value: asset.id,
                  label: asset.meta ? `${asset.label} — ${asset.meta}` : asset.label,
                }))}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-type">
                Paper type
              </label>
              <Select
                id="doc-type"
                value={docType}
                onChange={(value) => {
                  setDocType(value);
                  if (value !== 'custom') setCustomDocType('');
                }}
                options={[...typeChoices, { value: 'custom', label: 'Other / custom' }]}
              />
              {docType === 'custom' && (
                <Input
                  value={customDocType}
                  onChange={(event) => setCustomDocType(event.target.value)}
                  placeholder="Paper type, for example route permit"
                  className="mt-2"
                  aria-label="Custom paper type"
                />
              )}
            </div>
            <div>
              <label className="field-label" htmlFor="doc-status">
                Review status
              </label>
              <Select
                id="doc-status"
                value={docStatus}
                onChange={(value) => setDocStatus(value as typeof docStatus)}
                options={[
                  { value: 'pending', label: 'Pending review' },
                  { value: 'verified', label: 'Verified by me' },
                  { value: 'rejected', label: 'Rejected' },
                ]}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-number">
                Paper number
              </label>
              <Input
                id="doc-number"
                value={number}
                onChange={(event) => setNumber(event.target.value)}
                placeholder="Policy, RC, licence or permit number"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-issuer">
                Issuer
              </label>
              <Input
                id="doc-issuer"
                value={issuer}
                onChange={(event) => setIssuer(event.target.value)}
                placeholder="Insurance company, RTO or authority"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-from">
                Valid from
              </label>
              <Input
                id="doc-from"
                type="date"
                value={validFrom}
                onChange={(event) => setValidFrom(event.target.value)}
              />
            </div>
            <div>
              <label className="field-label" htmlFor="doc-to">
                Expiry
              </label>
              <Input
                id="doc-to"
                type="date"
                value={validTo}
                onChange={(event) => setValidTo(event.target.value)}
              />
            </div>
          </div>

          <div>
            <div className="field-label">Paper file</div>
            <FileUpload
              onUploaded={(file) => setFileRef(file.fileRef || file.url)}
              label="Upload a PDF or image of this paper (max 10 MB)"
            />
            {fileRef && (
              <div className="mt-2 flex items-center gap-2 text-xs text-ink-soft">
                <FileText className="h-3.5 w-3.5" />
                <a
                  href={resolveMediaUrl(fileRef)}
                  target="_blank"
                  rel="noreferrer"
                  className="font-semibold text-brand-700 hover:underline"
                >
                  {fileLabel(fileRef)}
                </a>
                <button
                  type="button"
                  onClick={() => setFileRef('')}
                  className="text-ink-mute hover:text-danger"
                >
                  Remove
                </button>
              </div>
            )}
          </div>

          <div>
            <label className="field-label" htmlFor="doc-notes">
              Notes
            </label>
            <textarea
              id="doc-notes"
              rows={2}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
              placeholder="Optional context for the next reviewer"
              className="w-full rounded-md border border-line bg-surface px-3 py-2 text-sm text-ink focus:border-brand-500"
            />
          </div>

          <div className="rounded-md border border-line bg-brand-50/40 p-3 text-xs text-ink-soft">
            OCR is not enabled yet. Enter the number and expiry manually. When the OCR layer is added, it will prefill
            these fields and flag low-confidence values for review.
          </div>

          {formError && <p role="alert" className="text-sm text-danger">{formError}</p>}

          <div className="flex justify-end gap-2 border-t border-line pt-4">
            <Button variant="secondary" onClick={() => setFormOpen(false)} disabled={saving}>
              Cancel
            </Button>
            <Button onClick={save} loading={saving} disabled={!canSaveType}>
              {editing ? 'Save new version' : 'Add paper'}
            </Button>
          </div>
        </div>
      </Modal>

      <ConfirmDanger
        open={Boolean(deleting)}
        title="Remove this paper"
        description={
          <span>
            Removing <strong>{deleting?.docTypeLabel}</strong> for{' '}
            <strong>{deleting?.assetLabel}</strong> hides the current version and removes it from compliance
            checks. Earlier versions remain in history. The reason is written to the audit log.
          </span>
        }
        confirmLabel="Remove paper"
        requireReason
        reasonLabel="Reason for removal"
        reasonHint="Explain why this paper is being removed. At least 5 characters."
        busy={deleteMutation.isPending}
        onClose={() => setDeleting(null)}
        onConfirm={(reason) => {
          if (deleting) deleteMutation.mutate({ id: deleting._id, reason });
        }}
      />

      <Modal
        open={Boolean(historyFor)}
        onClose={() => setHistoryFor(null)}
        title={historyFor ? `${historyFor.docTypeLabel} history — ${historyFor.assetLabel}` : 'Document history'}
      >
        {historyQuery.isLoading ? (
          <Skeleton className="h-24 w-full" />
        ) : (historyQuery.data ?? []).length === 0 ? (
          <p className="text-sm text-ink-soft">No earlier versions.</p>
        ) : (
          <div className="divide-y divide-line">
            {[...(historyQuery.data ?? [])]
              .sort((a, b) => b.version - a.version)
              .map((row) => (
                <div key={row._id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                  <span className="font-semibold text-ink">v{row.version}</span>
                  <span className="text-ink-soft">{row.number || 'No number'}</span>
                  <span className="text-xs text-ink-mute">
                    {fmtDate(row.validTo) || 'No expiry'}
                  </span>
                  <StatusPill tone={statusTone(row)}>{row.status}</StatusPill>
                  <span className="ml-auto text-xs text-ink-mute">
                    {row.updatedAt ? fmtDate(row.updatedAt) : ''}
                  </span>
                </div>
              ))}
          </div>
        )}
      </Modal>
    </div>
  );
}
