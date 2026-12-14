import { Link } from 'react-router-dom';
import { Button } from '@/shared/components/ui/Button';
import { featureLabel } from '@/app/feature-labels';

type Props = {
  permission?: string;
  reason?: 'role' | 'permission' | 'entitlement' | 'branch';
  planName?: string;
};

export function AccessDenied({ permission, reason = 'permission', planName }: Props) {
  const title =
    reason === 'entitlement'
      ? 'This needs a higher plan'
      : reason === 'branch'
        ? 'No access to this branch'
        : reason === 'role'
          ? 'Your role does not allow this'
          : 'You do not have access to this page';

  const feature = reason === 'entitlement' ? featureLabel(permission) : permission;

  const body =
    reason === 'entitlement'
      ? `${feature} is not part of ${planName || 'your current plan'}. You can add it by moving to a higher plan.`
      : reason === 'branch'
        ? `Your account is not assigned to ${permission || 'this branch'}.`
        : reason === 'role'
          ? `Your role does not include ${permission || 'this workspace'}.`
          : `Your role does not include ${permission || 'this section'}.`;

  return (
    <div className="flex flex-col items-center gap-3 rounded-lg border border-line bg-surface px-6 py-12 text-center">
      <h3 className="text-lg font-bold text-ink">{title}</h3>
      <p className="max-w-md text-sm text-ink-soft">{body} Ask the workspace owner if you need access.</p>
      <div className="flex flex-wrap justify-center gap-2">
        {reason === 'entitlement' && (
          <Link to="/admin/saas-billing">
            <Button>See available plans</Button>
          </Link>
        )}
        <Link to="/admin/dashboard">
          <Button variant="secondary">Back to dashboard</Button>
        </Link>
      </div>
    </div>
  );
}
