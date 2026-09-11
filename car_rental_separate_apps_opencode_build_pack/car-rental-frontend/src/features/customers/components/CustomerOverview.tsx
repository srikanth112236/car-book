import { Link } from 'react-router-dom';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { StatusBadge } from '@/shared/components/ui/Badge';
import type { Customer } from '@/features/customers/types';

export function CustomerOverview({ customer, leads }: { customer: Customer; leads: { _id: string; leadNumber: string; status: string }[] }) {
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle>
          {customer.customerNumber} <StatusBadge status={customer.status} />
        </CardTitle>
        <dl className="mt-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Name</dt><dd className="font-medium">{customer.name}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Phone</dt><dd className="font-medium">{customer.phone}</dd></div>
          {customer.email && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Email</dt><dd className="font-medium">{customer.email}</dd></div>}
          {customer.address && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Address</dt><dd className="font-medium">{customer.address}</dd></div>}
          {customer.referralCode && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Referral code</dt><dd className="font-mono font-medium">{customer.referralCode}</dd></div>}
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Since</dt><dd className="font-medium">{new Date(customer.createdAt).toLocaleDateString()}</dd></div>
        </dl>
        {customer.notes && <p className="mt-3 rounded-md bg-[#f7f9f8] p-3 text-sm text-ink-soft">{customer.notes}</p>}
      </Card>
      <Card>
        <CardTitle>Source leads ({leads.length})</CardTitle>
        {leads.length === 0 ? (
          <p className="mt-3 text-sm text-ink-mute">Created directly, not from a lead.</p>
        ) : (
          <ul className="mt-3 space-y-2">
            {leads.map((l) => (
              <li key={l._id} className="flex items-center justify-between gap-2 text-sm">
                <Link to={`/admin/leads/${l._id}`} className="font-medium text-brand-700 hover:underline">
                  {l.leadNumber}
                </Link>
                <StatusBadge status={l.status} />
              </li>
            ))}
          </ul>
        )}
      </Card>
    </div>
  );
}
