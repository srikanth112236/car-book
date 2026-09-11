import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { leadsApi, followUpsApi } from '@/features/leads/api/leads.api';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Lead, FollowUp } from '@/features/leads/types';

const PIPELINE_STAGES = [
  { id: 'New', label: 'New Inquiries', headerTone: 'border-t-blue-500' },
  { id: 'Contacted', label: 'Contacted', headerTone: 'border-t-amber-500' },
  { id: 'Qualified', label: 'Qualified', headerTone: 'border-t-indigo-500' },
  { id: 'Quote Sent', label: 'Quote Sent', headerTone: 'border-t-purple-500' },
  { id: 'Confirmed', label: 'Confirmed / Won', headerTone: 'border-t-emerald-500' },
  { id: 'Lost', label: 'Lost / Closed', headerTone: 'border-t-rose-500' },
] as const;

export function SalesPipelinePage() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const can = useCan();
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [search, setSearch] = useState('');

  // Strictly fetch pipeline leads for this sales executive
  const { data: leadsData, isLoading, refetch } = useQuery({
    queryKey: ['sales', 'leads', user?._id],
    queryFn: () => leadsApi.allForPipeline({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  const leads = useMemo(() => leadsData?.data || [], [leadsData]);

  // Followups for modal
  const { data: leadFollowUps = [] } = useQuery({
    queryKey: ['sales', 'lead-followups', selectedLead?._id],
    queryFn: () => (selectedLead ? followUpsApi.list({ leadId: selectedLead._id }) : Promise.resolve([])),
    enabled: !!selectedLead?._id,
  });

  // Filtered leads
  const filteredLeads = useMemo(() => {
    if (!search.trim()) return leads;
    const q = search.toLowerCase();
    return leads.filter(
      (l) =>
        l.name?.toLowerCase().includes(q) ||
        l.phone?.includes(q) ||
        l.vehicleCategory?.toLowerCase().includes(q)
    );
  }, [leads, search]);

  // Group by stage
  const grouped = useMemo(() => {
    const map: Record<string, Lead[]> = {
      New: [],
      Contacted: [],
      Qualified: [],
      'Quote Sent': [],
      Confirmed: [],
      Lost: [],
    };
    for (const lead of filteredLeads) {
      const st = String(lead.status);
      if (st === 'Won' || st === 'Confirmed') {
        map['Confirmed'].push(lead);
      } else if (st === 'Negotiation' || st === 'Proposal' || st === 'Quote Sent') {
        map['Quote Sent'].push(lead);
      } else if (map[st]) {
        map[st].push(lead);
      } else {
        map['New'].push(lead);
      }
    }
    return map;
  }, [filteredLeads]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">My Lead Pipeline</h1>
            <Badge tone="info">Personal Scope</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Visual stage-by-stage board for your assigned customer inquiries and deals.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div className="relative w-64">
            <Icon name="search" className="absolute left-2.5 top-2.5 h-3.5 w-3.5 text-ink-mute" />
            <input
              type="text"
              placeholder="Search pipeline cards..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Kanban Board Columns */}
      {isLoading ? (
        <div className="p-12 text-center text-sm text-ink-mute">Loading pipeline board...</div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4 items-start">
          {PIPELINE_STAGES.map((stage) => {
            const stageLeads = grouped[stage.id] || [];
            const stageValue = stageLeads.reduce((sum, l) => sum + (Number(l.estimatedValue) || 0), 0);

            return (
              <div
                key={stage.id}
                className={`flex flex-col rounded-xl bg-slate-50 border border-line shadow-xs overflow-hidden border-t-4 ${stage.headerTone}`}
              >
                {/* Column Header */}
                <div className="p-3 bg-white border-b border-line">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-xs text-ink">{stage.label}</span>
                    <span className="text-xs font-bold rounded-full bg-slate-100 text-slate-700 px-2 py-0.5">
                      {stageLeads.length}
                    </span>
                  </div>
                  <div className="mt-1 text-[11px] font-semibold text-emerald-700">
                    ₹{stageValue.toLocaleString()}
                  </div>
                </div>

                {/* Cards Container */}
                <div className="p-2.5 space-y-2.5 min-h-[450px] max-h-[75vh] overflow-y-auto custom-scrollbar">
                  {stageLeads.length === 0 ? (
                    <div className="py-8 text-center text-xs text-ink-mute italic">
                      No leads in stage
                    </div>
                  ) : (
                    stageLeads.map((lead) => (
                      <div
                        key={lead._id}
                        onClick={() => setSelectedLead(lead)}
                        className="p-3 bg-white rounded-lg border border-line/80 shadow-xs hover:border-brand-500 hover:shadow-md cursor-pointer transition-all flex flex-col gap-2"
                      >
                        <div className="flex items-start justify-between gap-1">
                          <span className="font-bold text-xs text-ink truncate">{lead.name}</span>
                          <Badge
                            tone={
                              lead.priority === 'High' || lead.priority === 'Urgent'
                                ? 'danger'
                                : lead.priority === 'Medium'
                                ? 'warn'
                                : 'neutral'
                            }
                          >
                            {lead.priority || 'Normal'}
                          </Badge>
                        </div>

                        <div className="text-[11px] text-ink-mute flex flex-col gap-0.5">
                          <span>📞 {lead.phone}</span>
                          {lead.vehicleCategory && (
                            <span className="inline-block mt-0.5 font-medium text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded w-fit">
                              🚗 {lead.vehicleCategory}
                            </span>
                          )}
                          {lead.travelDate && (
                            <span className="text-brand-700 font-medium">📅 {lead.travelDate}</span>
                          )}
                        </div>

                        <div className="pt-2 border-t border-line/60 flex items-center justify-between text-[11px]">
                          <span className="font-bold text-emerald-700">
                            {lead.estimatedValue ? `₹${lead.estimatedValue.toLocaleString()}` : '—'}
                          </span>
                          <span className="text-brand-600 hover:underline">View →</span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Read-Only Lead Details In-Depth Modal */}
      {selectedLead && (
        <Modal
          open={!!selectedLead}
          onClose={() => setSelectedLead(null)}
          title={`Inquiry Dossier: ${selectedLead.name}`}
        >
          <div className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h4 className="font-bold text-base text-ink">{selectedLead.name}</h4>
                <p className="text-xs text-ink-mute">
                  Assigned Lead Record · Created {new Date(selectedLead.createdAt).toLocaleDateString()}
                </p>
              </div>
              <div className="flex gap-2">
                <StatusBadge status={selectedLead.status} />
                <Badge tone="neutral">{selectedLead.priority || 'Normal'}</Badge>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Contact Phone</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.phone}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Email Address</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.email || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Trip Type</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.tripType || 'Car Rental'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Vehicle Category</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.vehicleCategory || 'Sedan / SUV'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Pickup Location</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.pickup || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Drop Destination</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.drop || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Travel Date</span>
                <span className="font-bold text-brand-700 mt-0.5 block">
                  {selectedLead.travelDate ? `${selectedLead.travelDate} ${selectedLead.pickupTime || ''}` : 'Flexible'}
                </span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line">
                <span className="text-ink-mute block font-medium">Estimated Value</span>
                <span className="font-bold text-emerald-700 mt-0.5 block">
                  {selectedLead.estimatedValue ? `₹${selectedLead.estimatedValue.toLocaleString()}` : '—'}
                </span>
              </div>
            </div>

            {selectedLead.notes && (
              <div className="p-3 bg-amber-50 rounded border border-amber-200 text-xs text-amber-900">
                <span className="font-bold block mb-1">Inquiry Notes:</span>
                {selectedLead.notes}
              </div>
            )}

            {/* Followups */}
            <div>
              <h5 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">
                Follow-ups ({leadFollowUps.length})
              </h5>
              {leadFollowUps.length === 0 ? (
                <div className="p-3 rounded border border-dashed border-line text-center text-xs text-ink-mute">
                  No follow-ups recorded yet.
                </div>
              ) : (
                <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
                  {leadFollowUps.map((fu: FollowUp) => (
                    <div key={fu._id} className="p-2.5 bg-white text-xs flex items-center justify-between gap-2">
                      <div>
                        <div className="font-medium text-ink">{fu.note || 'Scheduled call'}</div>
                        <div className="text-ink-mute text-[10px]">⏰ {new Date(fu.dueAt).toLocaleString()}</div>
                      </div>
                      <Badge tone={fu.status === 'completed' ? 'ok' : 'warn'}>{fu.status}</Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-2 flex items-center justify-between">
              <div>
                {can('quotes.create') && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="border-brand-300 text-brand-700 hover:bg-brand-50 font-semibold"
                    onClick={() => {
                      const id = selectedLead._id;
                      setSelectedLead(null);
                      navigate(`/sales/quotes/new?leadId=${id}`);
                    }}
                  >
                    <Icon name="finance" className="mr-1.5 h-3.5 w-3.5 text-brand-600" />
                    Generate Quote
                  </Button>
                )}
              </div>
              <Button variant="secondary" size="sm" onClick={() => setSelectedLead(null)}>
                Close
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesPipelinePage;
