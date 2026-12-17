import { useParams } from 'react-router-dom';
import { useCustomer } from '@/features/customers/hooks/useCustomers';
import { useCan } from '@/app/permissions';
import { CustomerOverview } from '@/features/customers/components/CustomerOverview';
import { CustomerPortalAccess } from '@/features/customers/components/CustomerPortalAccess';
import { CustomerBookings } from '@/features/customers/components/CustomerBookings';
import { CustomerPayments } from '@/features/customers/components/CustomerPayments';
import { CustomerInvoices } from '@/features/customers/components/CustomerInvoices';
import { CustomerRewards } from '@/features/customers/components/CustomerRewards';
import { CustomerReferrals } from '@/features/customers/components/CustomerReferrals';
import { CustomerReviews } from '@/features/customers/components/CustomerReviews';
import { CustomerActivity } from '@/features/customers/components/CustomerActivity';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Tabs } from '@/shared/components/ui/Tabs';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { ErrorState } from '@/shared/components/feedback/ErrorState';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';

export function CustomerDetailPage() {
  const { id } = useParams<{ id: string }>();
  const can = useCan();
  const { data: customer, isLoading, error, refetch } = useCustomer(id);

  if (!can('customers.view')) return <AccessDenied permission="customers.view" />;
  if (isLoading) return <Skeleton className="h-64 w-full" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!customer) return <ErrorState error={new Error('Customer not found')} />;

  return (
    <div className="space-y-5">
      <PageHeader title={customer.name} description={`${customer.customerNumber} · ${customer.phone}`} />
      <Tabs
        defaultTab="overview"
        tabs={[
          { id: 'overview', label: 'Overview', content: <CustomerOverview customer={customer} leads={customer.leads} /> },
          { id: 'portal', label: 'Portal access', content: <CustomerPortalAccess customer={customer} /> },
          { id: 'bookings', label: 'Bookings', content: <CustomerBookings customerId={customer._id} /> },
          { id: 'payments', label: 'Payments', content: <CustomerPayments customerId={customer._id} /> },
          { id: 'invoices', label: 'Invoices', content: <CustomerInvoices customerId={customer._id} /> },
          { id: 'rewards', label: 'Rewards', content: <CustomerRewards customerId={customer._id} /> },
          { id: 'referrals', label: 'Referrals', content: <CustomerReferrals customerId={customer._id} /> },
          { id: 'reviews', label: 'Reviews', content: <CustomerReviews /> },
          { id: 'activity', label: 'Activity', content: <CustomerActivity customerId={customer._id} /> },
        ]}
      />
    </div>
  );
}
