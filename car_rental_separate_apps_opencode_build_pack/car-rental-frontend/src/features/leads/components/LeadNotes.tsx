import { useState } from 'react';
import { useAddNote } from '@/features/leads/hooks/useLeads';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import type { LeadTimelineEntry } from '@/features/leads/types';

function formatDate(dateString?: string): string {
  if (!dateString) return 'Just now';
  return new Date(dateString).toLocaleString(undefined, {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
}

export function LeadNotes({ leadId, timeline = [] }: { leadId: string; timeline?: LeadTimelineEntry[] }) {
  const [note, setNote] = useState('');
  const { mutate, isPending } = useAddNote();

  // Filter notes entries from lead timeline
  const notesList = timeline.filter((t) => t.type === 'note');

  return (
    <Card className="space-y-4">
      <CardTitle>Internal Notes & Log</CardTitle>
      
      {/* Add note form */}
      <form
        className="space-y-3"
        onSubmit={(e) => {
          e.preventDefault();
          if (!note.trim()) return;
          mutate(
            { id: leadId, note: note.trim() },
            {
              onSuccess: () => setNote(''),
            },
          );
        }}
      >
        <label htmlFor="lead-note" className="sr-only">
          Note
        </label>
        <Textarea
          id="lead-note"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Type call outcomes, customer preferences, travel demands, or internal notes…"
          rows={3}
        />
        <div className="flex justify-end">
          <Button type="submit" loading={isPending} disabled={!note.trim()}>
            Save note
          </Button>
        </div>
      </form>

      {/* Saved notes timeline */}
      <div className="border-t border-line/80 pt-4">
        <h4 className="text-xs font-bold uppercase tracking-wider text-ink-mute mb-3">
          Saved Notes ({notesList.length})
        </h4>

        {notesList.length === 0 ? (
          <p className="text-xs text-ink-mute italic">No notes recorded yet. Type a note above to save.</p>
        ) : (
          <div className="space-y-2.5 max-h-80 overflow-y-auto pr-1">
            {notesList.slice().reverse().map((n, idx) => (
              <div
                key={n._id ?? idx}
                className="rounded-lg border border-line/70 bg-surface-soft p-3 text-xs shadow-2xs transition-all hover:bg-surface"
              >
                <div className="flex items-center justify-between gap-2 mb-1">
                  <span className="inline-flex items-center gap-1 font-bold text-brand-700">
                    <Icon name="crm" className="h-3.5 w-3.5" />
                    {n.createdBy ? `User (${n.createdBy.slice(-4)})` : 'Staff Note'}
                  </span>
                  <span className="text-[10px] text-ink-mute">{formatDate(n.createdAt)}</span>
                </div>
                <p className="text-ink whitespace-pre-wrap leading-relaxed font-medium">{n.message}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </Card>
  );
}
