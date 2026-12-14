import { Link } from 'react-router-dom';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';

const SECTIONS = [
  { title: 'Tenants & 360', to: '/superadmin/tenants', body: 'Tenant lifecycle, plan, usage, tickets, contracts and audit in one tenant view.' },
  { title: 'Subscription matrix', to: '/superadmin/plans', body: 'Prices, limits, feature gates and recommended matrix.' },
  { title: 'Unified catalogue', to: '/superadmin/catalogue', body: 'SaaS, CaaS, public pricing, offers and promos in one projection.' },
  { title: 'Support & CSAT', to: '/superadmin/support-tickets', body: 'Support queue, SLA, escalation and CSAT.' },
  { title: 'Partner governance', to: '/superadmin/team', body: 'Partner KYC, tiers, clawbacks and statements.' },
  { title: 'Contracts', to: '/superadmin/enterprise-contracts', body: 'Renewal, termination, linked invoices and SLA credits.' },
  { title: 'System health', to: '/superadmin/system-health', body: 'Mongo/Redis, gateways, webhook health and diagnostics.' },
  { title: 'Audit trail', to: '/superadmin/audit-logs', body: 'Security and platform operation history.' },
  { title: 'Outbox & webhooks', to: '/admin/outbox', body: 'Dead-letter and delivery inspection.' },
  { title: 'Release checklist', to: '/admin/data-export', body: 'Release evidence, backups and governance exports.' },
];

export function SuperadminGovernancePage() {
  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title="SuperAdmin Governance Console"
        description="One control surface for tenant, subscription, support, partner, contract, audit and platform health governance."
      />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {SECTIONS.map((section) => (
          <Link key={section.to} to={section.to} className="block rounded-2xl border border-line bg-surface p-5 transition hover:border-brand-400 hover:shadow-sm">
            <CardTitle>{section.title}</CardTitle>
            <p className="mt-2 text-xs text-ink-mute">{section.body}</p>
            <span className="mt-3 inline-block text-xs font-bold text-brand-700">Open →</span>
          </Link>
        ))}
      </div>
      <Card>
        <CardTitle>Governance rule</CardTitle>
        <p className="mt-2 text-sm text-ink-soft">
          Platform SuperAdmin governs metadata, plans, support, partners and platform health. Tenant business data remains tenant-scoped; support impersonation is separate, reason-bound, time-bound and audited.
        </p>
      </Card>
    </div>
  );
}
