import { PipelineCard } from './PipelineCard';
import { Badge } from '@/shared/components/ui/Badge';
import type { Lead, LeadStatus } from '@/features/leads/types';

export function PipelineColumn({
  status,
  leads,
  onMove,
  onDropLead,
  canEdit,
}: {
  status: LeadStatus;
  leads: Lead[];
  onMove: (id: string, status: string) => void;
  onDropLead: (leadId: string, status: string) => void;
  canEdit: boolean;
}) {
  return (
    <section
      aria-label={`${status} column`}
      onDragOver={(e) => {
        if (canEdit) {
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
        }
      }}
      onDrop={(e) => {
        e.preventDefault();
        const leadId = e.dataTransfer.getData('text/lead-id');
        if (leadId) onDropLead(leadId, status);
      }}
      className="w-72 shrink-0 snap-start rounded-xl border border-line bg-[#eef2f1] p-2"
    >
      <header className="flex items-center justify-between px-2 py-2">
        <h2 className="text-sm font-bold text-ink">{status}</h2>
        <Badge tone="neutral">{leads.length}</Badge>
      </header>
      <div className="max-h-[65vh] space-y-2 overflow-y-auto p-1">
        {leads.map((lead) => (
          <PipelineCard key={lead._id} lead={lead} onMove={onMove} canEdit={canEdit} />
        ))}
        {leads.length === 0 && <p className="px-2 py-4 text-center text-xs text-ink-mute">Drop leads here</p>}
      </div>
    </section>
  );
}
