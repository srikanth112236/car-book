import { pricingApi } from '@/features/bookings/api/bookings.api';
import { useCan } from '@/app/permissions';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { useState } from 'react';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

const METHODS = ['Cash', 'UPI', 'Card', 'Bank transfer', 'Online gateway', 'Other'];

export function RewardsSection({ wizard }: { wizard: WizardApi }) {
  const can = useCan();
  const toast = useToast();
  const { state, patch, quote } = wizard;
  const [checking, setChecking] = useState(false);

  if (!can('rewards.manage')) {
    return <p className="text-sm text-ink-mute">Reward redemption needs the rewards permission.</p>;
  }

  const preview = async () => {
    if (!state.customerId || !state.rewardPoints || !quote) {
      toast('Pick a customer, enter points and calculate a price first', 'danger');
      return;
    }
    setChecking(true);
    try {
      // Preview only: validated again server-side at redemption time.
      const r = await pricingApi.redeem({
        customerId: state.customerId,
        points: Number(state.rewardPoints),
        bookingTotal: quote.total,
      });
      patch({ rewardValue: r.value });
      toast(`Worth ₹${r.value} off`, 'ok');
    } catch (e: unknown) {
      patch({ rewardValue: 0 });
      toast(e instanceof Error ? e.message : 'Redemption check failed', 'danger');
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="space-y-2">
      <label htmlFor="bw-points" className="field-label">Redeem points (optional)</label>
      <div className="flex gap-2">
        <Input
          id="bw-points"
          type="number"
          min={0}
          value={state.rewardPoints}
          onChange={(e) => {
            patch({ rewardPoints: e.target.value, rewardValue: 0 });
          }}
          placeholder="e.g. 200"
        />
        <Button variant="secondary" onClick={preview} disabled={checking}>
          {checking ? '…' : 'Check value'}
        </Button>
      </div>
      {state.rewardValue > 0 && (
        <p>
          <Badge tone="ok">−₹{state.rewardValue.toLocaleString()} at confirmation</Badge>
        </p>
      )}
      <p className="text-xs text-ink-mute">Points are debited only when you confirm, inside the same flow.</p>
    </div>
  );
}

export function PaymentSection({ wizard }: { wizard: WizardApi }) {
  const { state, patch, quote, booking } = wizard;
  const balance = booking
    ? (booking.paymentSummary?.balance ?? booking.pricingSnapshot.total)
    : quote
      ? Math.max(0, quote.total - state.couponDiscount - state.rewardValue)
      : 0;

  return (
    <div className="space-y-3">
      <p className="text-sm">
        Balance due: <strong>₹{balance.toLocaleString()}</strong>
        {booking && <span className="text-ink-mute"> (booking {booking.bookingNumber})</span>}
      </p>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div>
          <label htmlFor="bw-pay-amt" className="field-label">Collect now (optional)</label>
          <Input
            id="bw-pay-amt"
            type="number"
            min={0}
            max={balance}
            value={state.payAmount}
            onChange={(e) => patch({ payAmount: e.target.value })}
            placeholder="0"
          />
        </div>
        <div>
          <label htmlFor="bw-pay-method" className="field-label">Method</label>
          <Select
            id="bw-pay-method"
            value={state.payMethod}
            onChange={(v) => patch({ payMethod: v })}
            options={METHODS.map((m) => ({ value: m, label: m }))}
          />
        </div>
      </div>
    </div>
  );
}
