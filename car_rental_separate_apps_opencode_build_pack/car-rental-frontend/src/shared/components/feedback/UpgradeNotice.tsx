import { Link } from 'react-router-dom';

export function UpgradeNotice({ feature, plan }: { feature: string; plan?: string | null }) {
  return (
    <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900">
      <div className="font-bold">This feature is not included in {plan || 'your current plan'}.</div>
      <p className="mt-1 text-xs text-amber-800">
        {feature} is a plan-gated capability. Ask your SuperAdmin to upgrade the workspace or enable an override.
      </p>
      <Link
        to="/admin/saas-billing"
        className="mt-2 inline-block rounded-lg bg-amber-600 px-3 py-1.5 text-xs font-bold text-white hover:bg-amber-700"
      >
        View plans & upgrade
      </Link>
    </div>
  );
}
