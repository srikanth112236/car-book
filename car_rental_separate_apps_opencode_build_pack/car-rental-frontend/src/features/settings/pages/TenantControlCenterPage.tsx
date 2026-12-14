import { Link } from 'react-router-dom';
import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { useAuthStore } from '@/app/store';
import { Icon } from '@/shared/components/ui/Icon';
import { Card } from '@/shared/components/ui/Card';
import { StatusPill } from '@/shared/components/patterns';
import { api } from '@/lib/api-client';
import { resolveActiveScope } from '@/shared/lib/handover-db';
import {
  listQueuedInspections,
  queuedMediaBytes,
  type QueuedInspection,
} from '@/shared/lib/offline-queue';

type ControlItem = {
  title: string;
  to: string;
  body: string;
  icon: string;
};

type ControlGroup = {
  heading: string;
  blurb: string;
  items: ControlItem[];
};

/**
 * Plain-English shortcut board for tenant admins. No internal terminology:
 * every label and sentence explains the outcome in everyday words.
 */
const GROUPS: ControlGroup[] = [
  {
    heading: 'Your plan and account',
    blurb: 'What you pay for, what you get, and the business details we keep on file.',
    items: [
      {
        title: 'Plan and usage',
        to: '/admin/entitlements',
        body: 'See what your plan includes, how much you have used this month, and how to move up a plan.',
        icon: 'reports',
      },
      {
        title: 'Subscription and invoices',
        to: '/admin/saas-billing',
        body: 'Your subscription payment, past invoices and receipts in one place.',
        icon: 'finance',
      },
      {
        title: 'Business account',
        to: '/admin/account',
        body: 'Business name, billing contact, and the people who can open this workspace.',
        icon: 'settings',
      },
    ],
  },
  {
    heading: 'Your team',
    blurb: 'Who can sign in, what each person can do, and which work needs your approval.',
    items: [
      {
        title: 'Team and access',
        to: '/admin/team',
        body: 'Add staff, choose what each person can open, and put them in the right branch.',
        icon: 'crm',
      },
      {
        title: 'Approvals waiting for you',
        to: '/admin/approvals',
        body: 'Approve refunds and big payments before the money leaves your account.',
        icon: 'booking',
      },
    ],
  },
  {
    heading: 'Money and records',
    blurb: 'Keep payments, invoices and the history of changes easy to check.',
    items: [
      {
        title: 'Payments that do not match',
        to: '/admin/reconciliation',
        body: 'Find payments, invoices and bookings that do not line up, and fix them.',
        icon: 'finance',
      },
      {
        title: 'History of changes',
        to: '/admin/audit-logs',
        body: 'A simple record of who changed what, and when it happened.',
        icon: 'reports',
      },
      {
        title: 'Paperwork and safety',
        to: '/admin/compliance',
        body: 'Keep vehicle papers, renewals and safety checks up to date so nothing is blocked.',
        icon: 'fleet',
      },
    ],
  },
  {
    heading: 'Connections and updates',
    blurb: 'Software that works with your workspace, and the updates we send to it.',
    items: [
      {
        title: 'Apps and connections',
        to: '/admin/integrations',
        body: 'Connect other software to your workspace and control which connections can be used.',
        icon: 'settings',
      },
      {
        title: 'Connected app updates',
        to: '/admin/outbox',
        body: 'See the updates we sent to your connected software, and send again anything that did not arrive.',
        icon: 'bell',
      },
    ],
  },
];

function OperationsHealth() {
  const [queued, setQueued] = useState<QueuedInspection[]>([]);
  const approvals = useQuery({
    queryKey: ['approvals-inbox-count'],
    queryFn: () => api<{ pending: number }>('/approvals/inbox/count'),
    refetchInterval: 60_000,
  });
  const audit = useQuery({
    queryKey: ['audit-verification-status'],
    queryFn: () =>
      api<{ valid: boolean | null; checked?: number; checkedAt?: string }>(
        '/audit-logs/verify/status',
      ),
    refetchInterval: 120_000,
  });

  useEffect(() => {
    const refresh = async () => {
      const active = resolveActiveScope();
      setQueued(await listQueuedInspections(active.companyId, active.userId));
    };
    void refresh();
    const onChange = () => void refresh();
    window.addEventListener('wh-offline-queue-change', onChange);
    return () => window.removeEventListener('wh-offline-queue-change', onChange);
  }, []);

  const pending = approvals.data?.pending || 0;
  const queuedBytes = queued.reduce((sum, entry) => sum + queuedMediaBytes(entry), 0);
  const auditValid = audit.data?.valid;

  return (
    <Card className="grid divide-y divide-line !p-0 sm:grid-cols-3 sm:divide-x sm:divide-y-0">
      <div className="p-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Approvals waiting</div>
        <div className="mt-1 flex items-center gap-2">
          <span className="text-2xl font-bold text-ink">{pending}</span>
          <StatusPill tone={pending > 0 ? 'warn' : 'ok'} dot>
            {pending > 0 ? 'Needs a decision' : 'Clear'}
          </StatusPill>
        </div>
        <Link to="/admin/approvals" className="mt-2 inline-block text-xs font-semibold text-brand-700 hover:underline">
          Open approvals
        </Link>
      </div>
      <div className="p-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Audit integrity</div>
        <div className="mt-1 flex items-center gap-2">
          <StatusPill
            tone={auditValid === false ? 'danger' : auditValid ? 'ok' : 'neutral'}
            dot
          >
            {auditValid === false ? 'Needs attention' : auditValid ? 'Verified' : 'Not checked yet'}
          </StatusPill>
        </div>
        <div className="mt-2 text-xs text-ink-soft">
          {audit.data?.checked ? `${audit.data.checked} entries` : 'Run the full check in History of changes.'}
        </div>
        <Link to="/admin/audit-logs" className="mt-2 inline-block text-xs font-semibold text-brand-700 hover:underline">
          Open history
        </Link>
      </div>
      <div className="p-4">
        <div className="text-[10px] font-bold uppercase tracking-wider text-ink-mute">Saved on this device</div>
        <div className="mt-1 text-2xl font-bold text-ink">{queued.length}</div>
        <div className="mt-1 text-xs text-ink-soft">
          {queued.length ? `${(queuedBytes / (1024 * 1024)).toFixed(1)} MB waiting to sync` : 'Nothing waiting to sync'}
        </div>
        <Link to="/admin/offline-queue" className="mt-2 inline-block text-xs font-semibold text-brand-700 hover:underline">
          Open saved handovers
        </Link>
      </div>
    </Card>
  );
}

export function TenantControlCenterPage() {
  const user = useAuthStore((s) => s.user);
  const business = user?.companyName || 'your business';

  return (
    <div className="mx-auto max-w-7xl space-y-8 p-6">
      <PageHeader
        title="Control Center"
        description={`Everything you need to run ${business}, explained in plain words. Choose the task you want to do.`}
      />

      <OperationsHealth />

      {GROUPS.map((group) => (
        <section key={group.heading} className="space-y-3">
          <div>
            <h2 className="text-lg font-bold text-ink">{group.heading}</h2>
            <p className="mt-0.5 text-sm text-ink-soft">{group.blurb}</p>
          </div>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {group.items.map((item) => (
              <Link
                key={item.to}
                to={item.to}
                className="group flex flex-col rounded-xl border border-line bg-surface p-5 transition hover:border-brand-500 hover:shadow-card"
              >
                <span className="flex h-10 w-10 items-center justify-center rounded-lg bg-brand-50 text-brand-700">
                  <Icon name={item.icon} />
                </span>
                <span className="mt-3 text-base font-bold text-ink">{item.title}</span>
                <span className="mt-1 flex-1 text-sm text-ink-soft">{item.body}</span>
                <span className="mt-3 text-sm font-bold text-brand-700 group-hover:underline">Open →</span>
              </Link>
            ))}
          </div>
        </section>
      ))}

      <div className="rounded-xl border border-line bg-surface p-5">
        <h2 className="text-base font-bold text-ink">Good to know</h2>
        <ul className="mt-3 space-y-2 text-sm text-ink-soft">
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden="true" />
            You only see the parts of the app your role allows. Ask the owner if you need more access.
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden="true" />
            Every change is saved in the history, so you can always check who did what.
          </li>
          <li className="flex gap-2">
            <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-brand-600" aria-hidden="true" />
            If something is not part of your plan, you will see a clear message with the option to upgrade — nothing fails silently.
          </li>
        </ul>
      </div>
    </div>
  );
}
