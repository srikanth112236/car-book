import { useState } from 'react';
import { useCompleteFollowUp, useFollowUps, useLead, useSaveFollowUp } from '@/features/leads/hooks/useLeads';
import { useCan } from '@/app/permissions';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { DateTimePicker } from '@/shared/components/ui/DateTimePicker';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { StatusBadge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { nextLeadStatuses } from '@/features/leads/types';

export function LeadFollowUps({ leadId }: { leadId: string }) {
  const can = useCan();
  const canEdit = can('leads.edit');
  const { data, isLoading, refetch } = useFollowUps(leadId);
  const { data: lead } = useLead(leadId);
  const { mutate: save, isPending: saving } = useSaveFollowUp(() => {
    setDue('');
    setNote('');
    void refetch();
  });
  const { mutate: complete, isPending: syncing } = useCompleteFollowUp();
  const [due, setDue] = useState('');
  const [note, setNote] = useState('');
  const [syncStage, setSyncStage] = useState<Record<string, string>>({});
  const stageOptions = lead ? nextLeadStatuses(lead.status) : [];

  return (
    <Card>
      <CardTitle>Follow-ups</CardTitle>
      <form
        className="mt-3 space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!due) return;
          save({ leadId, dueAt: new Date(due).toISOString(), note: note || undefined });
        }}
      >
        <div>
          <span id="fu-due-label" className="field-label">Due at</span>
          <DateTimePicker id="fu-due" value={due} onChange={setDue} />
        </div>
        <div>
          <label htmlFor="fu-note" className="field-label">Note</label>
          <Textarea id="fu-note" rows={2} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What to discuss" />
        </div>
        <div className="flex justify-end">
          <Button type="submit" loading={saving} disabled={!due}>
            Schedule
          </Button>
        </div>
      </form>
      <div className="mt-4 space-y-2">
        {isLoading && <Skeleton className="h-12 w-full" />}
        {(data ?? []).map((f) => (
          <div key={f._id} className="flex flex-wrap items-center gap-2 rounded-md border border-line p-3 text-sm">
            <StatusBadge status={f.status} />
            <span className="font-medium">{new Date(f.dueAt).toLocaleString()}</span>
            {f.note && <span className="text-ink-soft">Plan: {f.note}</span>}
            {f.outcome && (
              <span className="rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[11px] font-semibold text-emerald-800">
                Outcome: {String(f.outcome).replace(/-/g, ' ')}
              </span>
            )}
            {f.resultNote && <span className="text-ink-soft">Result: {f.resultNote}</span>}
            {f.status === 'pending' && canEdit && (
              <Button variant="ghost" size="sm" onClick={() => complete({ id: f._id })} className="ml-auto">
                Mark done
              </Button>
            )}
            {f.status === 'completed' && canEdit && stageOptions.length > 0 && (
              <span className="ml-auto flex items-center gap-1.5">
                <Select
                  value={syncStage[f._id] ?? ''}
                  options={[{ value: '', label: 'Sync stage…' }, ...stageOptions.map((s) => ({ value: s, label: s }))]}
                  onChange={(v) => setSyncStage((p) => ({ ...p, [f._id]: v }))}
                  size="sm"
                />
                <Button
                  variant="secondary"
                  size="sm"
                  disabled={!syncStage[f._id] || syncing}
                  onClick={() =>
                    complete(
                      { id: f._id, input: { moveToStatus: syncStage[f._id] } },
                      { onSuccess: () => setSyncStage((p) => ({ ...p, [f._id]: '' })) },
                    )
                  }
                >
                  Apply
                </Button>
              </span>
            )}
          </div>
        ))}
        {!isLoading && (data ?? []).length === 0 && (
          <p className="text-sm text-ink-mute">No follow-ups scheduled.</p>
        )}
      </div>
    </Card>
  );
}
