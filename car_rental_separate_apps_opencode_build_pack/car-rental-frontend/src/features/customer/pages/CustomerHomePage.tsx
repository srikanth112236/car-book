import { Link, Navigate } from 'react-router-dom';
import { usePortalStore } from '@/features/customer-portal/store';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';

export function CustomerHomePage() {
  const phone = usePortalStore((s) => s.phone);
  if (phone) return <Navigate to="/customer/dashboard" replace />;

  return (
    <div className="space-y-5">
      <Card>
        <CardTitle>Book your ride</CardTitle>
        <CardDescription>
          Airport transfers, outstation trips and hourly packages — with upfront pricing.
        </CardDescription>
        <div className="mt-4 flex flex-wrap gap-2">
          <Link to="/customer/quote">
            <Button>Request a quote</Button>
          </Link>
          <Link to="/customer/login">
            <Button variant="secondary">Track my trips</Button>
          </Link>
        </div>
      </Card>
      <Card>
        <CardTitle>My trips</CardTitle>
        <CardDescription>Sign in with your booking phone number to see trips, invoices and reward points.</CardDescription>
        <div className="mt-4">
          <Link to="/customer/login">
            <Button variant="secondary">Sign in</Button>
          </Link>
        </div>
      </Card>
    </div>
  );
}
