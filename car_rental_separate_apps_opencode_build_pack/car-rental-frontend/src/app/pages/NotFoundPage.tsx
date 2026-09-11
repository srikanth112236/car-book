import { Link } from 'react-router-dom';
import { Button } from '@/shared/components/ui/Button';
import { PageHeader } from '@/shared/components/layout/PageHeader';

export function NotFoundPage() {
  return (
    <div className="flex min-h-screen flex-col items-center justify-center gap-4 p-6 text-center">
      <PageHeader title="Page not found" description="The page you are looking for does not exist." />
      <Link to="/admin">
        <Button>Back to dashboard</Button>
      </Link>
    </div>
  );
}
