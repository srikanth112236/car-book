import { useState, useEffect } from 'react';
import { useCan } from '@/app/permissions';
import { useAssignLead, useMoveLead } from '@/features/leads/hooks/useLeads';
import { salesExecutiveOptionsApi } from '@/features/leads/api/lookup.api';
import { useQuery } from '@tanstack/react-query';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Select } from '@/shared/components/ui/Select';
import { Button } from '@/shared/components/ui/Button';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { LeadScoreBadge } from '@/features/leads/components/LeadScoreBadge';
import { nextLeadStatuses, type Lead } from '@/features/leads/types';

export function LeadOverview({ lead }: { lead: Lead }) {
  const can = useCan();
  const { mutate: move, isPending: moving } = useMoveLead();
  const { mutate: assign, isPending: assigning } = useAssignLead();
  const [assignee, setAssignee] = useState(lead.assignedUserId ?? '');

  useEffect(() => {
    setAssignee(lead.assignedUserId ?? '');
  }, [lead.assignedUserId]);

  const { data: salesExecutives, isLoading: loadingSales } = useQuery({
    queryKey: ['lookup', 'sales-executives'],
    queryFn: salesExecutiveOptionsApi.list,
    enabled: can('leads.assign'),
  });

  const currentAssigneeName =
    lead.assignedUser?.name ||
    (salesExecutives ?? []).find((s) => s._id === lead.assignedUserId)?.name;
  const next = nextLeadStatuses(lead.status);

  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <Card>
        <CardTitle className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <span>{lead.leadNumber}</span>
            <StatusBadge status={lead.status} />
          </div>
          <LeadScoreBadge
            score={lead.score ?? 0}
            grade={lead.scoreGrade ?? 'Cold'}
            breakdown={lead.scoreBreakdown}
          />
        </CardTitle>
        <dl className="mt-4 space-y-2.5 text-sm">
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Customer</dt><dd className="font-medium">{lead.name} · {lead.phone}</dd></div>
          {lead.email && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Email</dt><dd className="font-medium">{lead.email}</dd></div>}
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Trip</dt><dd className="font-medium">{[lead.pickup, lead.drop].filter(Boolean).join(' → ') || '—'}</dd></div>
          {lead.travelDate && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Travel</dt><dd className="font-medium">{new Date(lead.travelDate).toLocaleDateString()}{lead.pickupTime ? ` · ${lead.pickupTime}` : ''}</dd></div>}
          {lead.passengers ? <div className="flex justify-between gap-4"><dt className="text-ink-mute">Passengers</dt><dd className="font-medium">{lead.passengers}</dd></div> : null}
          {lead.vehicleCategory && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Vehicle</dt><dd className="font-medium">{lead.vehicleCategory}</dd></div>}
          {lead.tripType && <div className="flex justify-between gap-4"><dt className="text-ink-mute">Trip type</dt><dd className="font-medium">{lead.tripType}</dd></div>}
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Value</dt><dd className="font-medium">₹{lead.estimatedValue ?? 0}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Source</dt><dd className="font-medium">{lead.source}</dd></div>
          <div className="flex justify-between gap-4"><dt className="text-ink-mute">Priority</dt><dd className="font-medium">{lead.priority}</dd></div>
        </dl>
        {lead.notes && <p className="mt-3 rounded-md bg-[#f7f9f8] p-3 text-sm text-ink-soft">{lead.notes}</p>}
      </Card>
      <Card>
        <CardTitle>Assignment & status</CardTitle>
        <div className="mt-4 space-y-4">
          {can('leads.assign') && (
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <label htmlFor="lead-assign" className="field-label mb-0">
                  Assigned to
                  {currentAssigneeName ? (
                    <span className="font-semibold text-brand-700"> — {currentAssigneeName}</span>
                  ) : (
                    <span className="text-ink-mute font-normal"> — Unassigned</span>
                  )}
                </label>
                <span className="text-[11px] font-semibold text-brand-700 bg-brand-50 border border-brand-200 px-2 py-0.5 rounded-full">
                  Sales Executives Only
                </span>
              </div>
              <div className="flex gap-2">
                <Select
                  id="lead-assign"
                  placeholder={loadingSales ? 'Loading sales executives...' : 'Select Sales Executive'}
                  value={assignee}
                  options={(salesExecutives ?? []).map((s) => ({
                    value: s._id,
                    label: `${s.name}${s.email ? ` (${s.email})` : ''}`,
                  }))}
                  onChange={(v) => setAssignee(v)}
                />
                <Button
                  variant="secondary"
                  disabled={assigning || !assignee || assignee === lead.assignedUserId}
                  onClick={() => assign({ id: lead._id, userId: assignee })}
                >
                  {assigning ? 'Assigning...' : 'Assign'}
                </Button>
              </div>
              {lead.assignedUserId && assignee === lead.assignedUserId && (
                <p className="mt-1.5 text-xs text-emerald-700 flex items-center gap-1">
                  ✓ Currently assigned to {currentAssigneeName}. All updates reflect in their sales dashboard.
                </p>
              )}
            </div>
          )}
          {can('leads.edit') && (
            <div>
              <span className="field-label">Change status</span>
              {next.length === 0 ? (
                <p className="text-sm text-ink-mute">Terminal state — no further moves.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {next.map((s) => (
                    <Button key={s} variant="secondary" size="sm" disabled={moving} onClick={() => move({ id: lead._id, status: s })}>
                      {s}
                    </Button>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>
      </Card>
    </div>
  );
}
