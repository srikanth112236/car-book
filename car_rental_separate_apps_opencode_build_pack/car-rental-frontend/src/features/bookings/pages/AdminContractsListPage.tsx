import { useEffect, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useBranchStore } from '@/app/branch-store';
import { useCompanySettings } from '@/features/settings/hooks/useSettings';
import { InfoHeader } from '@/shared/components/feedback/InfoHelp';
import {
  DataList,
  PageContainer,
  Section,
  SignatureProgress,
  StatusPill,
} from '@/shared/components/patterns';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Badge } from '@/shared/components/ui/Badge';
import { Drawer } from '@/shared/components/ui/Drawer';
import { Pagination } from '@/shared/components/data/Pagination';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { fmtDateTime } from '@/lib/format';
import { DigitalRentalAgreementDocument } from '@/features/bookings/components/DigitalRentalAgreementDocument';
import { assetClassLabel } from '@/features/fleet/fleet-copy';

type SignedRole = 'customer' | 'driver' | 'staff';

type ContractRow = {
  _id: string;
  bookingNumber: string;
  status: string;
  assetClass?: string;
  withDriver: boolean;
  scheduledAt?: string;
  returnAt?: string;
  customer?: { name?: string; phone?: string; email?: string } | null;
  vehicle?: { make?: string; model?: string; registrationNumber?: string; assetClass?: string; meterType?: string } | null;
  driver?: { name?: string; phone?: string } | null;
  contractNumber?: string | null;
  archiveVersion?: number | null;
  signedAt?: string | null;
  signatures: Record<SignedRole, boolean>;
  stage: 'fully_signed' | 'partially_signed' | 'not_started';
  pickupVerifiedAt?: string | null;
  returnVerifiedAt?: string | null;
};

const STAGE: Record<ContractRow['stage'], { label: string; tone: 'ok' | 'warn' | 'neutral' }> = {
  fully_signed: { label: 'Fully signed', tone: 'ok' },
  partially_signed: { label: 'Partially signed', tone: 'warn' },
  not_started: { label: 'Not started', tone: 'neutral' },
};

function assetName(row: ContractRow) {
  if (row.vehicle) return [row.vehicle.make, row.vehicle.model].filter(Boolean).join(' ') || 'Asset';
  return assetClassLabel(row.assetClass);
}

function signatureRoles(row: ContractRow) {
  return [
    { key: 'customer', label: 'Customer', signed: row.signatures.customer },
    { key: 'driver', label: 'Driver', signed: row.signatures.driver, optional: !row.withDriver },
    { key: 'staff', label: 'Company', signed: row.signatures.staff },
  ];
}

export function AdminContractsListPage() {
  const { activeBranchId, activeBranchName } = useBranchStore();
  const { data: companySettings } = useCompanySettings();
  const [params, setParams] = useSearchParams();

  const page = Math.max(1, Number(params.get('page') || '1'));
  const status = (params.get('status') as 'all' | 'signed' | 'pending') || 'all';
  const search = params.get('search') || '';
  const selectedId = params.get('contract') || '';

  const [searchInput, setSearchInput] = useState(search);
  const [mobileOpen, setMobileOpen] = useState(false);
  const [documentId, setDocumentId] = useState<string | null>(null);

  useEffect(() => {
    setSearchInput(search);
  }, [search]);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      const nextSearch = searchInput.trim();
      if (nextSearch === search) return;
      const next = new URLSearchParams(params);
      if (nextSearch) next.set('search', nextSearch);
      else next.delete('search');
      next.set('page', '1');
      setParams(next, { replace: true });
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

  const query = new URLSearchParams({ page: String(page), limit: '25' });
  if (status !== 'all') query.set('status', status);
  if (search) query.set('search', search);
  if (activeBranchId && activeBranchId !== 'all') query.set('branchId', activeBranchId);

  const list = useQuery({
    queryKey: ['contracts', page, status, search, activeBranchId],
    queryFn: () => api<{ data: ContractRow[]; meta: any }>(`/contracts?${query.toString()}`),
  });

  const detail = useQuery({
    queryKey: ['contract', 'detail', selectedId],
    queryFn: () => api<any>(`/bookings/${selectedId}`),
    enabled: Boolean(selectedId),
  });

  const rows = list.data?.data ?? [];
  const meta = list.data?.meta;
  const counts = meta?.counts ?? { all: meta?.total ?? 0, signed: 0, pending: 0 };

  const selectedRow = useMemo(() => rows.find((row) => row._id === selectedId), [rows, selectedId]);

  const selectRow = (id: string) => {
    updateParams({ contract: id });
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      setMobileOpen(true);
    }
  };

  useEffect(() => {
    if (!selectedId) return;
    if (typeof window !== 'undefined' && window.matchMedia('(max-width: 1023px)').matches) {
      setMobileOpen(true);
    }
  }, [selectedId]);

  return (
    <PageContainer wide>
      <InfoHeader
        title="Digital contracts"
        description="Every agreement, its signature state and its handover passes — read live from the server."
        help={{
          title: 'Digital contracts — how this page works',
          intro:
            'The list is the contract store. Select a contract to see the parties, the asset, the period, the signatures and the archive version. All values come from the server, never from this browser.',
          sections: [
            { heading: 'Signature stages', body: 'Not started, partially signed, or fully signed. A driver signature is only required when the booking includes a driver.' },
            { heading: 'Handover passes', body: 'Pickup and return passes are separate and each can be verified once. The verification time is shown in the detail panel.' },
            { heading: 'Archive', body: 'Each signature adds an immutable version with a hash. The latest version is shown here.' },
            { heading: 'Search and filters', body: 'Search by booking, contract, customer, phone or plate. Filters and search are kept in the address bar so a view can be shared.' },
          ],
        }}
        actions={<Badge tone="neutral">Branch: {activeBranchName}</Badge>}
      />

      <Card className="p-3">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex w-full gap-2 lg:max-w-md">
            <input
              type="search"
              placeholder="Search booking, contract, customer, plate"
              value={searchInput}
              onChange={(event) => setSearchInput(event.target.value)}
              className="h-10 w-full rounded-md border border-line bg-surface px-3 text-sm"
              aria-label="Search contracts"
            />
            <Button
              variant="secondary"
              onClick={() => updateParams({ search: searchInput.trim() || null, page: '1' })}
            >
              Search
            </Button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {[
              { key: 'all', label: `All (${counts.all})` },
              { key: 'signed', label: `Fully signed (${counts.signed})` },
              { key: 'pending', label: `Needs signatures (${counts.pending})` },
            ].map((tab) => (
              <button
                key={tab.key}
                type="button"
                onClick={() => updateParams({ status: tab.key === 'all' ? null : tab.key, page: '1' })}
                className={`rounded-lg px-3 py-1.5 text-sm font-semibold transition ${
                  status === tab.key ? 'bg-brand-600 text-white' : 'bg-brand-50 text-ink-soft hover:bg-brand-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>
      </Card>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,26rem)_minmax(0,1fr)]">
        <Card className="overflow-hidden !p-0">
          {list.isLoading ? (
            <div className="space-y-2 p-3">
              {Array.from({ length: 6 }).map((_, index) => (
                <Skeleton key={index} className="h-20 w-full" />
              ))}
            </div>
          ) : list.error ? (
            <div className="p-4">
              <ErrorState error={list.error} onRetry={() => void list.refetch()} />
            </div>
          ) : rows.length === 0 ? (
            <div className="p-4">
              <EmptyState
                title={search || status !== 'all' ? 'No contracts match' : 'No contracts yet'}
                description={
                  search || status !== 'all'
                    ? 'Clear the search or filter to see the full contract store.'
                    : 'Contracts appear here automatically when a booking is created.'
                }
                action={
                  (search || status !== 'all') && (
                    <Button variant="secondary" onClick={() => updateParams({ search: null, status: null, page: '1' })}>
                      Clear filters
                    </Button>
                  )
                }
              />
            </div>
          ) : (
            <>
              <ul className="max-h-[calc(100vh-22rem)] divide-y divide-line overflow-y-auto" aria-label="Contracts">
                {rows.map((row) => {
                  const stage = STAGE[row.stage];
                  const selected = row._id === selectedId;
                  return (
                    <li key={row._id}>
                      <button
                        type="button"
                        onClick={() => selectRow(row._id)}
                        aria-current={selected ? 'true' : undefined}
                        className={`flex w-full flex-col gap-2 px-4 py-3 text-left transition-colors ${
                          selected ? 'bg-brand-50' : 'hover:bg-brand-50/40'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="truncate text-sm font-semibold text-ink">
                              {row.contractNumber || 'Contract not generated'}
                            </div>
                            <div className="truncate text-xs text-ink-mute">
                              {row.bookingNumber} · {row.customer?.name || 'Customer'}
                            </div>
                          </div>
                          <StatusPill tone={stage.tone}>{stage.label}</StatusPill>
                        </div>
                        <div className="grid grid-cols-2 gap-2 text-[11px] text-ink-soft">
                          <span className="truncate">{assetName(row)}</span>
                          <span className="truncate text-right">
                            {row.vehicle?.registrationNumber || assetClassLabel(row.assetClass)}
                          </span>
                        </div>
                        <div className="flex items-end justify-between gap-2">
                          <span className="text-[11px] text-ink-mute">
                            {row.scheduledAt ? new Date(row.scheduledAt).toLocaleDateString() : 'Start not set'}
                          </span>
                          <SignatureProgress compact roles={signatureRoles(row)} className="w-36" />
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
          <ContractDetail
            selectedId={selectedId}
            row={selectedRow}
            detail={detail}
            onOpenDocument={() => setDocumentId(selectedId)}
            onClear={() => updateParams({ contract: null })}
          />
        </div>
      </div>

      <Drawer
        open={Boolean(selectedId) && mobileOpen}
        onClose={() => setMobileOpen(false)}
        title="Contract"
        className="max-w-xl"
      >
        <ContractDetail
          selectedId={selectedId}
          row={selectedRow}
          detail={detail}
          onOpenDocument={() => {
            setMobileOpen(false);
            setDocumentId(selectedId);
          }}
          onClear={() => {
            setMobileOpen(false);
            updateParams({ contract: null });
          }}
        />
      </Drawer>

      {documentId && detail.data && (() => {
        const booking: any = detail.data;
        const contract = booking.digitalContract || {};
        const signatures = contract.signatures || {};
        const pickup = booking.pickupHandover;
        const settings: any = companySettings || {};
        return (
          <DigitalRentalAgreementDocument
            bookingNumber={booking.bookingNumber}
            customerName={booking.customer?.name || 'Customer'}
            customerPhone={booking.customer?.phone || ''}
            customerEmail={booking.customer?.email || ''}
            customerAddress={booking.customer?.address || ''}
            vehicleModel={[booking.vehicle?.make, booking.vehicle?.model].filter(Boolean).join(' ') || assetClassLabel(booking.assetClass)}
            plateNumber={booking.vehicle?.registrationNumber || ''}
            pickupLocation={booking.trip?.pickupAddress || booking.trip?.pickup || ''}
            dropoffLocation={booking.trip?.dropAddress || booking.trip?.drop || ''}
            scheduledAt={booking.scheduledAt ? fmtDateTime(booking.scheduledAt) : ''}
            returnAt={booking.trip?.returnAt ? fmtDateTime(booking.trip.returnAt) : ''}
            totalFare={Number(booking.pricingSnapshot?.total ?? 0)}
            preTripChecklist={pickup ? {
              fuelLevelPct: pickup.fuelLevel ?? null,
              odometerKm: pickup.meterReading ?? pickup.odometer ?? null,
              interiorClean: pickup.interiorClean,
              exteriorScratches: pickup.exteriorScratches || [],
              inspectedAt: pickup.scannedAt ? fmtDateTime(pickup.scannedAt) : '',
            } : undefined}
            driverName={booking.driver?.name || ''}
            driverPhone={booking.driver?.phone || ''}
            companyName={settings.companyName}
            companyAddress={settings.address}
            companyPhone={settings.contactPhone}
            companyEmail={settings.contactEmail}
            companyTaxId={settings.taxId}
            adminSignatureUrl={signatures.staff?.signatureDataUrl || contract.staffSignatureDataUrl}
            driverSignatureUrl={signatures.driver?.signatureDataUrl || contract.driverSignatureDataUrl}
            customerSignatureUrl={signatures.customer?.signatureDataUrl || contract.customerSignatureDataUrl}
            signedAt={contract.signedAt ? fmtDateTime(contract.signedAt) : undefined}
            onClose={() => setDocumentId(null)}
          />
        );
      })()}
    </PageContainer>
  );
}

function ContractDetail({
  selectedId,
  row,
  detail,
  onOpenDocument,
  onClear,
}: {
  selectedId: string;
  row: ContractRow | undefined;
  detail: { isLoading: boolean; error: unknown; data: any; refetch: () => void };
  onOpenDocument: () => void;
  onClear: () => void;
}) {
  if (!selectedId) {
    return (
      <Card className="flex h-full min-h-[24rem] flex-col items-center justify-center gap-2 p-8 text-center">
        <h3 className="text-base font-bold text-ink">Choose a contract</h3>
        <p className="max-w-sm text-sm text-ink-soft">
          Select a contract from the list to see its parties, asset, signatures, handover passes and archive.
        </p>
      </Card>
    );
  }

  if (detail.isLoading || !row || !detail.data) {
    if (detail.error) return <ErrorState error={detail.error} onRetry={() => detail.refetch()} />;
    return (
      <Card className="space-y-3 p-5">
        <Skeleton className="h-6 w-56" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-24 w-full" />
        <Skeleton className="h-40 w-full" />
      </Card>
    );
  }

  const booking: any = detail.data;
  const contract = booking.digitalContract || {};
  const signatures = contract.signatures || {};
  const pickup = booking.pickupHandover;
  const stage = STAGE[row.stage];
  const meterUnit = booking.vehicle?.meterType === 'hours' ? 'hours' : 'km';

  return (
    <Card className="space-y-5 p-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="text-lg font-bold text-ink">{row.contractNumber || 'Contract not generated'}</h2>
            <StatusPill tone={stage.tone}>{stage.label}</StatusPill>
          </div>
          <p className="mt-1 text-sm text-ink-mute">
            {row.bookingNumber} · {row.customer?.name || 'Customer'}
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant="secondary" size="sm" onClick={onClear}>
            Clear
          </Button>
          <Button size="sm" onClick={onOpenDocument}>
            Open document
          </Button>
        </div>
      </div>

      <Section title="Parties and asset">
        <DataList
          columns={2}
          items={[
            { label: 'Customer', value: row.customer?.name || 'Customer', hint: row.customer?.phone || row.customer?.email || 'No contact' },
            { label: 'Driver', value: row.driver?.name || 'Not assigned', hint: row.driver?.phone || '' },
            { label: 'Asset', value: assetName(row), hint: row.vehicle?.registrationNumber || '' },
            { label: 'Type', value: assetClassLabel(row.vehicle?.assetClass || row.assetClass) },
          ]}
        />
      </Section>

      <Section title="Period and passes">
        <DataList
          columns={2}
          items={[
            { label: 'Starts', value: row.scheduledAt ? fmtDateTime(row.scheduledAt) : 'Not set' },
            { label: 'Ends', value: row.returnAt ? fmtDateTime(row.returnAt) : 'Not set' },
            { label: 'Pickup pass', value: row.pickupVerifiedAt ? fmtDateTime(row.pickupVerifiedAt) : 'Not verified' },
            { label: 'Return pass', value: row.returnVerifiedAt ? fmtDateTime(row.returnVerifiedAt) : 'Not verified' },
          ]}
        />
      </Section>

      <Section title="Signatures">
        <SignatureProgress
          roles={[
            { key: 'customer', label: 'Customer', signed: row.signatures.customer, signedAt: signatures.customer?.signedAt ? fmtDateTime(signatures.customer.signedAt) : undefined },
            { key: 'driver', label: 'Driver', signed: row.signatures.driver, optional: !row.withDriver, signedAt: signatures.driver?.signedAt ? fmtDateTime(signatures.driver.signedAt) : undefined },
            { key: 'staff', label: 'Company', signed: row.signatures.staff, signedAt: signatures.staff?.signedAt ? fmtDateTime(signatures.staff.signedAt) : undefined },
          ]}
        />
        <p className="mt-2 text-xs text-ink-mute">
          {row.archiveVersion
            ? `Latest archived version ${row.archiveVersion}${contract.signedAt ? ` · ${fmtDateTime(contract.signedAt)}` : ''}`
            : 'No archive yet. The first signature creates version 1.'}
        </p>
      </Section>

      <Section title="Pickup record">
        {pickup ? (
          <DataList
            columns={2}
            items={[
              {
                label: 'Reading',
                value:
                  pickup.meterReading != null
                    ? `${pickup.meterReading} ${pickup.meterUnit || meterUnit}`
                    : pickup.odometer != null
                      ? `${pickup.odometer} km`
                      : 'Not recorded',
              },
              { label: 'Fuel / charge', value: pickup.fuelLevel != null ? `${pickup.fuelLevel}%` : 'Not recorded' },
              { label: 'Status', value: pickup.status || 'Recorded' },
              { label: 'Notes', value: pickup.notes || 'None' },
            ]}
          />
        ) : (
          <p className="text-sm text-ink-soft">No pickup handover recorded yet.</p>
        )}
      </Section>
    </Card>
  );
}
