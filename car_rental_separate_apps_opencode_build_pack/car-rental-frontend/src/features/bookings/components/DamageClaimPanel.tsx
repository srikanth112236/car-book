import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { invoicesApi } from '@/features/finance/api/finance.api';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { useToast } from '@/shared/components/feedback/Toast';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Modal } from '@/shared/components/ui/Modal';
import { fmtDateTime, inr } from '@/lib/format';

type ClaimStatus = 'none' | 'customer_reported' | 'proposed' | 'approved' | 'billed' | 'waived' | 'rejected';

const STATUS_LABEL: Record<string, string> = {
  none: 'No claim',
  customer_reported: 'Customer reported',
  proposed: 'Waiting for approval',
  approved: 'Approved',
  billed: 'Billed',
  waived: 'Waived',
  rejected: 'Declined',
};

const STATUS_TONE: Record<string, 'neutral' | 'warn' | 'ok' | 'brand' | 'danger'> = {
  none: 'neutral',
  customer_reported: 'warn',
  proposed: 'warn',
  approved: 'ok',
  billed: 'brand',
  waived: 'ok',
  rejected: 'danger',
};

function damageItems(inspection: any): any[] {
  return Array.isArray(inspection?.damage) && inspection.damage.length
    ? inspection.damage
    : Array.isArray(inspection?.damageClaim?.lineItems)
      ? inspection.damageClaim.lineItems
      : [];
}

function damageAmount(inspection: any): number {
  return damageItems(inspection).reduce(
    (sum, item) => sum + Math.max(0, Number(item?.charge ?? item?.amount ?? 0)),
    0,
  );
}

function damageLabel(inspection: any): string {
  const labels = damageItems(inspection)
    .map((item) => String(item?.label || item?.description || '').trim())
    .filter(Boolean);
  return labels.slice(0, 3).join(', ');
}

export function DamageClaimPanel({
  bookingId,
  bookingNumber,
  onChanged,
}: {
  bookingId: string;
  bookingNumber?: string;
  onChanged?: () => void;
}) {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { user } = useAuthStore();
  const can = useCan();
  const canManage = can('inspection.manage');
  const canInvoice = can('invoices.manage');
  const [editorOpen, setEditorOpen] = useState(false);
  const [description, setDescription] = useState('');
  const [amount, setAmount] = useState('');
  const [formError, setFormError] = useState<string | null>(null);

  const inspections = useQuery({
    queryKey: ['inspections', 'booking', bookingId],
    queryFn: () => bookingsApi.listInspections(bookingId),
    enabled: Boolean(bookingId),
  });

  const returnInspection = useMemo(() => {
    const returns = (inspections.data || []).filter((row: any) => row?.type === 'return');
    return returns.find((row: any) => row?.damageClaim && row.damageClaim.status !== 'none') || returns[0];
  }, [inspections.data]);
  const claim = returnInspection?.damageClaim;
  const status = String(claim?.status || 'none') as ClaimStatus;
  const items = damageItems(returnInspection);
  const suggestedAmount = Number(claim?.amount ?? damageAmount(returnInspection) ?? 0);
  const claimAmount = Number(claim?.amount ?? suggestedAmount);
  const customerPayable = Number(claim?.customerPayable ?? claim?.amount ?? suggestedAmount);
  const waiverAbsorbed = Number(claim?.waiverApplied?.absorbed ?? 0);
  const samePerson = Boolean(
    claim?.proposedBy && user?._id && String(claim.proposedBy) === String(user._id),
  );

  const invalidate = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ['inspections', 'booking', bookingId] }),
      queryClient.invalidateQueries({ queryKey: ['booking', bookingId] }),
      queryClient.invalidateQueries({ queryKey: ['bookings'] }),
      queryClient.invalidateQueries({ queryKey: ['invoices'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'bookings'] }),
      queryClient.invalidateQueries({ queryKey: ['admin', 'booking'] }),
    ]);
    onChanged?.();
  };

  const saveClaim = useMutation({
    mutationFn: () =>
      bookingsApi.upsertDamageClaim(returnInspection._id, {
        description: description.trim(),
        amount: Number(amount),
        lineItems: items.length
          ? items
          : [{ label: description.trim(), amount: Number(amount) }],
      }),
    onSuccess: async () => {
      toast('Damage claim opened. A second team member must approve it.', 'ok');
      setEditorOpen(false);
      setFormError(null);
      await invalidate();
    },
    onError: (err: any) => setFormError(err?.message || 'Could not save the damage claim.'),
  });

  const approveClaim = useMutation({
    mutationFn: () => bookingsApi.approveDamageClaim(returnInspection._id),
    onSuccess: async () => {
      toast('Damage claim approved and added to the booking balance.', 'ok');
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Could not approve the damage claim.', 'danger'),
  });

  const invoiceClaim = useMutation({
    mutationFn: async () => {
      const invoice: any = await invoicesApi.generate(bookingId);
      if (!invoice?._id) throw new Error('Could not generate the booking invoice');
      await bookingsApi.linkDamageInvoice(returnInspection._id, String(invoice._id));
      return invoice;
    },
    onSuccess: async (invoice: any) => {
      toast(`Invoice ${invoice?.invoiceNumber || ''} created and linked to the claim.`, 'ok');
      await invalidate();
    },
    onError: (err: any) => toast(err?.message || 'Could not create the damage invoice.', 'danger'),
  });

  if (inspections.isLoading || !returnInspection) return null;

  const openEditor = () => {
    setDescription(String(claim?.description || damageLabel(returnInspection) || '').trim());
    setAmount(String(suggestedAmount || ''));
    setFormError(null);
    setEditorOpen(true);
  };

  const busy = saveClaim.isPending || approveClaim.isPending || invoiceClaim.isPending;

  return (
    <>
      <Card className="space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Damage claim</CardTitle>
            <p className="mt-1 text-xs text-ink-soft">
              Open a claim from the return inspection, get a second-person approval, then link the invoice.
            </p>
          </div>
          <Badge tone={STATUS_TONE[status] || 'neutral'}>{STATUS_LABEL[status] || status}</Badge>
        </div>

        {status === 'none' && (
          <div className="rounded-lg border border-line bg-surface-soft/60 p-3 text-sm text-ink-soft">
            No damage claim has been opened for {bookingNumber || 'this booking'} yet.
          </div>
        )}

        {status === 'customer_reported' && (
          <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-sm text-ink-soft">
            The customer reported damage. Open a formal claim so it can be approved and billed.
          </div>
        )}

        {status === 'rejected' && (
          <div className="rounded-lg border border-danger/30 bg-danger/5 p-3 text-sm text-ink-soft">
            This claim was declined{claim?.rejectionReason ? `: ${claim.rejectionReason}` : '.'} You can reopen it with corrected details.
          </div>
        )}

        {(status === 'proposed' || status === 'billed' || status === 'waived' || status === 'approved') && (
          <div className="grid gap-2 text-xs sm:grid-cols-4">
            <Metric label="Claim amount" value={inr(Number(claim?.amount ?? suggestedAmount))} />
            <Metric label="Waiver absorbed" value={inr(waiverAbsorbed)} />
            <Metric label="Customer payable" value={inr(customerPayable)} />
            <Metric
              label="Proposed"
              value={claim?.proposedAt ? fmtDateTime(claim.proposedAt) : '—'}
            />
          </div>
        )}

        {status === 'proposed' && (
          <div className="space-y-2 rounded-lg border border-warn/30 bg-warn/5 p-3">
            <p className="text-sm font-bold text-ink">Waiting for a second approver</p>
            <p className="text-xs text-ink-soft">
              {samePerson
                ? 'You raised this claim. A different team member must approve it.'
                : 'Approve the claim to add the customer-payable amount to the booking balance.'}
            </p>
            {claimAmount <= 0 && (
              <p className="text-xs font-semibold text-warn">
                Add a claim amount before approval. Use “Edit claim” to enter it.
              </p>
            )}
            {canManage ? (
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  onClick={() => approveClaim.mutate()}
                  loading={approveClaim.isPending}
                  disabled={samePerson || busy || claimAmount <= 0}
                >
                  Approve claim
                </Button>
                <Button size="sm" variant="secondary" onClick={openEditor} disabled={busy}>
                  Edit claim
                </Button>
              </div>
            ) : (
              <p className="text-xs font-semibold text-ink-soft">
                A team member with inspection permission must approve or edit this claim.
              </p>
            )}
          </div>
        )}

        {status === 'billed' && (
          <div className="space-y-2 rounded-lg border border-brand-200 bg-brand-50 p-3">
            <p className="text-sm font-bold text-brand-900">Approved and billed to the booking</p>
            <p className="text-xs text-brand-900/80">
              {inr(customerPayable)} is on the booking balance
              {waiverAbsorbed > 0 ? ` after ${inr(waiverAbsorbed)} was absorbed by the damage waiver` : ''}.
            </p>
            {claim?.invoiceId ? (
              <Link
                to={`/admin/invoices/${claim.invoiceId}`}
                className="inline-flex min-h-9 items-center rounded-md border border-brand-300 bg-surface px-3 text-xs font-bold text-brand-800 hover:bg-brand-100"
              >
                View linked invoice
              </Link>
            ) : canInvoice ? (
              <Button
                size="sm"
                onClick={() => invoiceClaim.mutate()}
                loading={invoiceClaim.isPending}
                disabled={busy}
              >
                Create invoice &amp; link
              </Button>
            ) : (
              <p className="text-xs font-semibold text-brand-900/80">
                A finance user with invoice permission must create and link the invoice.
              </p>
            )}
          </div>
        )}

        {status === 'waived' && (
          <div className="rounded-lg border border-ok/30 bg-ok/5 p-3 text-sm text-ink-soft">
            The damage waiver absorbed this claim. No invoice is needed.
          </div>
        )}

        {status === 'approved' && (
          <div className="rounded-lg border border-ok/30 bg-ok/5 p-3 text-sm text-ink-soft">
            The claim was approved with no billable amount.
          </div>
        )}

        {status !== 'proposed' && status !== 'billed' && status !== 'waived' && status !== 'approved' && (
          <div>
            {canManage ? (
              <Button size="sm" onClick={openEditor} disabled={busy}>
                {status === 'rejected' ? 'Reopen claim' : 'Open damage claim'}
              </Button>
            ) : (
              <p className="text-xs font-semibold text-ink-soft">
                A team member with inspection permission can open a claim for this return.
              </p>
            )}
          </div>
        )}
      </Card>

      <Modal
        open={editorOpen}
        onClose={() => {
          if (!saveClaim.isPending) setEditorOpen(false);
        }}
        title={claim ? 'Update damage claim' : 'Open damage claim'}
      >
        <div className="space-y-4">
          <div>
            <label className="field-label" htmlFor="damage-description">
              What was damaged?
            </label>
            <Textarea
              id="damage-description"
              value={description}
              onChange={(e) => {
                setDescription(e.target.value);
                setFormError(null);
              }}
              placeholder="Rear bumper scratch, left mirror cracked…"
              rows={3}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="damage-amount">
              Claim amount (₹)
            </label>
            <Input
              id="damage-amount"
              type="number"
              min={1}
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setFormError(null);
              }}
              placeholder="0"
            />
          </div>
          {items.length > 0 && (
            <div className="rounded-lg border border-line bg-surface-soft/60 p-3">
              <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">Return inspection items</p>
              <ul className="mt-1 space-y-1 text-xs text-ink-soft">
                {items.map((item: any, index: number) => (
                  <li key={`${item?.label || 'damage'}-${index}`} className="flex justify-between gap-2">
                    <span>{item?.label || item?.description || 'Damage'}</span>
                    <span className="font-bold">{inr(Number(item?.charge ?? item?.amount ?? 0))}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-[11px] text-ink-mute">
            Saving records a proposed claim. It does not change the booking total until a second team member approves it.
          </p>
          {formError && <p className="text-xs font-semibold text-danger">{formError}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setEditorOpen(false)} disabled={saveClaim.isPending}>
              Cancel
            </Button>
            <Button
              onClick={() => {
                if (description.trim().length < 5) {
                  setFormError('Describe the damage in at least 5 characters.');
                  return;
                }
                if (!Number.isFinite(Number(amount)) || Number(amount) <= 0) {
                  setFormError('Enter a claim amount greater than 0.');
                  return;
                }
                setFormError(null);
                saveClaim.mutate();
              }}
              loading={saveClaim.isPending}
            >
              Save claim
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface-soft/60 p-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-0.5 font-bold text-ink">{value}</p>
    </div>
  );
}
