import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { fmtDateTime, inr } from '@/lib/format';

export function DamageDisputePanel({ bookingId }: { bookingId: string }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  const inspections = useQuery({
    queryKey: ['portal', 'inspections', bookingId],
    queryFn: () => portalApi.inspections(bookingId),
    enabled: Boolean(bookingId),
  });

  const claimInspection = useMemo(() => {
    const rows = inspections.data || [];
    const latestReturn = rows.find((row: any) => row?.type === 'return');
    return latestReturn?.damageClaim && latestReturn.damageClaim.status !== 'none'
      ? latestReturn
      : null;
  }, [inspections.data]);
  const claim = claimInspection?.damageClaim;

  const dispute = useMutation({
    mutationFn: () => portalApi.disputeInspectionDamage(String(claimInspection._id), reason.trim()),
    onSuccess: async () => {
      toast('Damage dispute submitted. The operations team will review it.', 'ok');
      setOpen(false);
      setReason('');
      await qc.invalidateQueries({ queryKey: ['portal', 'inspections', bookingId] });
    },
    onError: (err: any) => setError(err?.message || 'Could not submit the dispute.'),
  });

  if (inspections.isLoading || !claimInspection || !claim) return null;
  if (!['billed', 'approved', 'proposed', 'disputed', 'waived'].includes(String(claim.status))) return null;

  const disputed = String(claim.status) === 'disputed' || claimInspection.dispute?.status === 'open';
  const amount = Number(claim.amount || 0);
  const payable = Number(claim.customerPayable ?? amount);
  const waived = Number(claim.waiverApplied?.absorbed || 0);

  return (
    <>
      <Card className="mt-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Damage claim</CardTitle>
          <Badge tone={disputed ? 'warn' : claim.status === 'waived' ? 'ok' : 'info'}>
            {disputed ? 'Dispute under review' : String(claim.status)}
          </Badge>
        </div>

        <div className="grid gap-2 text-xs sm:grid-cols-3">
          <Info label="Claim amount" value={inr(amount)} />
          <Info label="Waiver absorbed" value={inr(waived)} />
          <Info label="Your payable" value={inr(payable)} />
        </div>

        {claim.description && (
          <p className="rounded-lg border border-line bg-surface-soft/60 p-3 text-xs text-ink-soft">
            {claim.description}
          </p>
        )}

        {disputed ? (
          <div className="rounded-lg border border-warn/30 bg-warn/5 p-3 text-xs text-ink-soft">
            <p className="font-bold text-ink">Dispute submitted</p>
            <p className="mt-1">{claimInspection.dispute?.reason || claim.disputeReason || reason || 'Your dispute is with the operations team.'}</p>
            {claimInspection.dispute?.raisedAt && (
              <p className="mt-1 text-ink-mute">Raised {fmtDateTime(claimInspection.dispute.raisedAt)}</p>
            )}
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-[11px] text-ink-mute">
              If this damage assessment is wrong, request a review with evidence.
            </p>
            <Button size="sm" variant="secondary" onClick={() => { setOpen(true); setError(null); }}>
              Dispute this damage
            </Button>
          </div>
        )}
      </Card>

      <Modal open={open} onClose={() => { if (!dispute.isPending) setOpen(false); }} title="Dispute damage claim">
        <div className="space-y-3">
          <p className="rounded-lg border border-line bg-surface-soft/60 p-3 text-xs text-ink-soft">
            The claim is currently {inr(payable)} payable after {inr(waived)} waiver coverage. Explain why the assessment or amount is wrong.
          </p>
          <div>
            <label className="field-label" htmlFor="damage-dispute-reason">Reason for dispute</label>
            <Textarea
              id="damage-dispute-reason"
              rows={4}
              value={reason}
              onChange={(e) => { setReason(e.target.value); setError(null); }}
              placeholder="Describe the evidence or correction needed…"
            />
          </div>
          {error && <p className="text-xs font-semibold text-danger">{error}</p>}
          <div className="flex justify-end gap-2">
            <Button variant="secondary" onClick={() => setOpen(false)} disabled={dispute.isPending}>Cancel</Button>
            <Button
              onClick={() => {
                if (reason.trim().length < 5) {
                  setError('Write at least 5 characters so the dispute can be reviewed.');
                  return;
                }
                dispute.mutate();
              }}
              loading={dispute.isPending}
            >
              Submit dispute
            </Button>
          </div>
        </div>
      </Modal>
    </>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-surface p-2">
      <p className="text-[10px] font-bold uppercase tracking-wide text-ink-mute">{label}</p>
      <p className="mt-0.5 font-bold text-ink">{value}</p>
    </div>
  );
}
