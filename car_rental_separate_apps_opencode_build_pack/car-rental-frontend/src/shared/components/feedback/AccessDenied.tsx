import { Link } from 'react-router-dom';
import { Button } from '@/shared/components/ui/Button';

export function AccessDenied({ permission }: { permission?: string }) {
  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-12 text-center">
      <h3 className="text-lg font-bold text-ink">Access denied</h3>
      <p className="max-w-md text-sm text-ink-soft">
        Your role doesn&apos;t include {permission ? <code className="font-mono">{permission}</code> : 'this section'}.
        Ask an administrator if you need access.
      </p>
      <Link to="/admin/dashboard">
        <Button variant="secondary">Back to dashboard</Button>
      </Link>
    </div>
  );
}
