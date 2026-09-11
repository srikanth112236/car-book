import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useCan } from '@/app/permissions';
import { Combobox } from '@/shared/components/ui/Combobox';
import { Select } from '@/shared/components/ui/Select';
import type { WizardApi } from '@/features/bookings/hooks/useBookingWizard';

const TYPES = ['one-way', 'round-trip', 'local package', 'hourly', 'outstation', 'airport transfer', 'manual/custom'];

export function CustomerSection({ wizard }: { wizard: WizardApi }) {
  const can = useCan();
  const { data } = useQuery({
    queryKey: ['lookup', 'customers'],
    queryFn: () =>
      api<{ success: boolean; data: { _id: string; name: string; phone: string }[] }>('/customers?page=1&limit=100').then(
        (r) => r.data,
      ),
    enabled: can('customers.view'),
  });

  return (
    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
      <div>
        <label htmlFor="bw-type" className="field-label">Booking type</label>
        <Select
          id="bw-type"
          value={wizard.state.bookingType}
          onChange={(v) => wizard.patch({ bookingType: v })}
          options={TYPES.map((t) => ({ value: t, label: t }))}
        />
      </div>
      <div>
        <span className="field-label">Customer {can('customers.view') ? '' : '(no access — optional)'}</span>
        <Combobox
          label="Customer"
          value={wizard.state.customerId}
          onChange={(v) => wizard.patch({ customerId: v })}
          placeholder={can('customers.view') ? 'Search customers…' : 'Customer lookup unavailable'}
          options={(data ?? []).map((c) => ({ value: c._id, label: `${c.name} · ${c.phone}` }))}
        />
      </div>
    </div>
  );
}
