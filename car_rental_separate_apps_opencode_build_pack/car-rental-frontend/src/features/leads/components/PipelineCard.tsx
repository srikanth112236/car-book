import { useState } from 'react';
import { Link } from 'react-router-dom';
import { Badge } from '@/shared/components/ui/Badge';
import { Select } from '@/shared/components/ui/Select';
import { nextLeadStatuses, type Lead } from '@/features/leads/types';

export function PipelineCard({
  lead,
  onMove,
  canEdit,
}: {
  lead: Lead;
  onMove: (id: string, status: string) => void;
  canEdit: boolean;
}) {
  const [moving, setMoving] = useState(false);
  const options = nextLeadStatuses(lead.status);

  return (
    <article
      draggable={canEdit}
      onDragStart={(e) => {
        e.dataTransfer.setData('text/lead-id', lead._id);
        e.dataTransfer.effectAllowed = 'move';
      }}
      className="cursor-grab rounded-lg border border-line bg-surface p-3 shadow-card active:cursor-grabbing"
    >
      <Link to={`/admin/leads/${lead._id}`} className="text-sm font-bold text-brand-700 hover:underline">
        {lead.leadNumber}
      </Link>
      <p className="mt-0.5 truncate text-sm text-ink">{lead.name}</p>
      <p className="truncate text-xs text-ink-mute">
        {[lead.pickup, lead.drop].filter(Boolean).join(' → ') || lead.phone}
      </p>
      <div className="mt-2 flex items-center justify-between gap-2">
        <Badge tone={lead.priority === 'urgent' ? 'danger' : 'neutral'}>{lead.priority}</Badge>
        {canEdit &&
          (moving ? (
            <Select
              aria-label={`Move ${lead.leadNumber} to status`}
              autoFocus
              value=""
              options={options.map((s) => ({ value: s, label: s }))}
              onChange={(v) => {
                if (v) onMove(lead._id, v);
                setMoving(false);
              }}
              onBlur={() => setMoving(false)}
              size="sm"
            />
          ) : (
            <button
              type="button"
              onClick={() => setMoving(true)}
              className="min-h-9 rounded-md px-2 text-xs font-semibold text-brand-700 hover:bg-brand-50"
            >
              Move
            </button>
          ))}
      </div>
      <span className="sr-only">Drag to another column or use Move to change status. Current: {lead.status}</span>
    </article>
  );
}
