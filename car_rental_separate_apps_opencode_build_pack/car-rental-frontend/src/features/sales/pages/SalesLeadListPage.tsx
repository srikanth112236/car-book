import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { leadsApi, followUpsApi } from '@/features/leads/api/leads.api';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Lead, FollowUp } from '@/features/leads/types';

export function SalesLeadListPage() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const can = useCan();
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('ALL');
  const [priorityFilter, setPriorityFilter] = useState('ALL');
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);

  // Strictly fetch leads assigned to this sales representative
  const { data: leadsData, isLoading, refetch } = useQuery({
    queryKey: ['sales', 'leads', user?._id],
    queryFn: () => leadsApi.allForPipeline({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  const leads = useMemo(() => leadsData?.data || [], [leadsData]);

  // Fetch followups for selected lead when modal opens
  const { data: leadFollowUps = [] } = useQuery({
    queryKey: ['sales', 'lead-followups', selectedLead?._id],
    queryFn: () => (selectedLead ? followUpsApi.list({ leadId: selectedLead._id }) : Promise.resolve([])),
    enabled: !!selectedLead?._id,
  });

  // Client-side filtering
  const filteredLeads = useMemo(() => {
    return leads.filter((lead) => {
      if (statusFilter !== 'ALL' && lead.status !== statusFilter) return false;
      if (priorityFilter !== 'ALL' && (lead.priority || 'Normal') !== priorityFilter) return false;
      if (search.trim()) {
        const q = search.toLowerCase();
        const matchesName = lead.name?.toLowerCase().includes(q);
        const matchesPhone = lead.phone?.includes(q);
        const matchesEmail = lead.email?.toLowerCase().includes(q);
        const matchesCat = lead.vehicleCategory?.toLowerCase().includes(q);
        const matchesRoute = (lead.pickup || '').toLowerCase().includes(q) || (lead.drop || '').toLowerCase().includes(q);
        if (!matchesName && !matchesPhone && !matchesEmail && !matchesCat && !matchesRoute) return false;
      }
      return true;
    });
  }, [leads, search, statusFilter, priorityFilter]);

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">My Assigned Leads</h1>
            <Badge tone="info">Assigned Leads</Badge>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Displaying qualified inquiries and leads assigned specifically to your sales account.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Filter Toolbar */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
            <input
              type="text"
              placeholder="Search by customer name, phone, email, vehicle, destination..."
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              className="w-full pl-9 pr-4 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="flex gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Statuses</option>
              <option value="New">New</option>
              <option value="Contacted">Contacted</option>
              <option value="Qualified">Qualified</option>
              <option value="Quote Sent">Quote Sent</option>
              <option value="Negotiation">Negotiation</option>
              <option value="Confirmed">Confirmed</option>
              <option value="Lost">Lost</option>
              <option value="Cancelled">Cancelled</option>
            </select>

            <select
              value={priorityFilter}
              onChange={(e) => setPriorityFilter(e.target.value)}
              className="px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
            >
              <option value="ALL">All Priorities</option>
              <option value="Urgent">Urgent</option>
              <option value="High">High</option>
              <option value="Medium">Medium</option>
              <option value="Normal">Normal</option>
              <option value="Low">Low</option>
            </select>
          </div>
        </div>
      </Card>

      {/* Leads Table */}
      <Card className="p-0 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="px-4 py-3">Lead / Contact</th>
                <th className="px-4 py-3">Trip Specifications</th>
                <th className="px-4 py-3">Vehicle Class</th>
                <th className="px-4 py-3">Estimated Value</th>
                <th className="px-4 py-3">Priority</th>
                <th className="px-4 py-3">Stage Status</th>
                <th className="px-4 py-3">Assigned Date</th>
                <th className="px-4 py-3 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoading ? (
                <tr>
                  <td colSpan={8} className="px-4 py-8 text-center text-ink-mute">
                    Loading your assigned leads...
                  </td>
                </tr>
              ) : filteredLeads.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-12 text-center text-ink-mute">
                    <Icon name="leads" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No matching assigned leads found.
                  </td>
                </tr>
              ) : (
                filteredLeads.map((lead) => (
                  <tr
                    key={lead._id}
                    className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                    onClick={() => setSelectedLead(lead)}
                  >
                    <td className="px-4 py-3 font-medium">
                      <div className="font-bold text-ink text-sm">{lead.name}</div>
                      <div className="text-ink-mute text-[11px] mt-0.5">📞 {lead.phone}</div>
                      {lead.email && <div className="text-ink-mute text-[11px]">✉️ {lead.email}</div>}
                    </td>

                    <td className="px-4 py-3">
                      <div className="font-semibold text-ink">
                        {lead.tripType || 'Car Rental'}
                      </div>
                      <div className="text-ink-mute text-[11px] mt-0.5">
                        {lead.pickup ? `From: ${lead.pickup}` : 'Pickup not specified'}
                      </div>
                      {lead.drop && <div className="text-ink-mute text-[11px]">To: {lead.drop}</div>}
                      {lead.travelDate && (
                        <div className="text-brand-700 font-medium text-[11px] mt-0.5">
                          📅 {lead.travelDate} {lead.pickupTime || ''}
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3">
                      <span className="font-medium text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                        {lead.vehicleCategory || 'Any Category'}
                      </span>
                      {lead.passengers && (
                        <div className="text-[11px] text-ink-mute mt-0.5">
                          👥 {lead.passengers} Pax
                        </div>
                      )}
                    </td>

                    <td className="px-4 py-3 font-bold text-emerald-700 text-sm">
                      {lead.estimatedValue ? `₹${lead.estimatedValue.toLocaleString()}` : '—'}
                    </td>

                    <td className="px-4 py-3">
                      <Badge
                        tone={
                          lead.priority === 'Urgent' || lead.priority === 'High'
                            ? 'danger'
                            : lead.priority === 'Medium'
                            ? 'warn'
                            : 'neutral'
                        }
                      >
                        {lead.priority || 'Normal'}
                      </Badge>
                    </td>

                    <td className="px-4 py-3">
                      <StatusBadge status={lead.status} />
                    </td>

                    <td className="px-4 py-3 text-ink-mute text-[11px]">
                      {new Date(lead.createdAt).toLocaleDateString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        year: 'numeric',
                      })}
                    </td>

                    <td className="px-4 py-3 text-right">
                      <div className="flex items-center justify-end gap-2">
                        {can('quotes.create') && (
                          <Button
                            variant="secondary"
                            size="sm"
                            className="border-brand-300 text-brand-700 hover:bg-brand-50 font-semibold"
                            onClick={(e) => {
                              e.stopPropagation();
                              navigate(`/sales/quotes/new?leadId=${lead._id}`);
                            }}
                          >
                            Generate Quote
                          </Button>
                        )}
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedLead(lead);
                          }}
                        >
                          View Details
                        </Button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Card>

      {/* Read-Only Lead Details In-Depth Modal */}
      {selectedLead && (
        <Modal
          open={!!selectedLead}
          onClose={() => setSelectedLead(null)}
          title={`Lead Dossier: ${selectedLead.name}`}
        >
          <div className="space-y-5 max-h-[80vh] overflow-y-auto pr-1">
            {/* Lead Status Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 border border-line rounded-lg">
              <div>
                <span className="text-xs text-ink-mute block">Current Pipeline Stage</span>
                <span className="text-base font-black text-ink">{selectedLead.status}</span>
              </div>
              <div className="flex items-center gap-2">
                <Badge tone={selectedLead.priority === 'High' ? 'danger' : 'neutral'}>
                  Priority: {selectedLead.priority || 'Normal'}
                </Badge>
                {selectedLead.source && <Badge tone="info">Source: {selectedLead.source}</Badge>}
              </div>
            </div>

            {/* Client & Travel Details */}
            <div>
              <h4 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">Customer & Trip Specs</h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Primary Phone</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.phone}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Email Address</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.email || '—'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Vehicle Category</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.vehicleCategory || 'Sedan / SUV'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Trip Type</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.tripType || 'Rental'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Pickup Location</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.pickup || '—'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Destination / Drop</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.drop || '—'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Travel Date & Time</span>
                  <span className="font-bold text-brand-700 mt-0.5 block">
                    {selectedLead.travelDate ? `${selectedLead.travelDate} ${selectedLead.pickupTime || ''}` : 'Flexible'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Passenger Count</span>
                  <span className="font-bold text-ink mt-0.5 block">{selectedLead.passengers ? `${selectedLead.passengers} Pax` : '—'}</span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Estimated Value</span>
                  <span className="font-bold text-emerald-700 mt-0.5 block">
                    {selectedLead.estimatedValue ? `₹${selectedLead.estimatedValue.toLocaleString()}` : '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Notes Section */}
            {selectedLead.notes && (
              <div>
                <h4 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">Customer Requirements & Notes</h4>
                <div className="p-3.5 bg-amber-50/70 border border-amber-200 rounded-lg text-xs text-amber-950 whitespace-pre-wrap">
                  {selectedLead.notes}
                </div>
              </div>
            )}

            {/* Scheduled Follow-ups for this lead */}
            <div>
              <h4 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">
                Follow-ups on File ({leadFollowUps.length})
              </h4>
              {leadFollowUps.length === 0 ? (
                <div className="p-4 rounded border border-dashed border-line text-center text-xs text-ink-mute">
                  No follow-ups recorded for this lead yet.
                </div>
              ) : (
                <div className="divide-y divide-line border border-line rounded-lg overflow-hidden">
                  {leadFollowUps.map((fu: FollowUp) => (
                    <div key={fu._id} className="p-3 bg-white text-xs flex items-center justify-between gap-3">
                      <div>
                        <div className="font-semibold text-ink">{fu.note || 'Scheduled call/meeting'}</div>
                        <div className="text-ink-mute text-[11px] mt-0.5">
                          ⏰ Due: {new Date(fu.dueAt).toLocaleString()}
                        </div>
                      </div>
                      <Badge tone={fu.status === 'completed' ? 'ok' : 'warn'}>
                        {fu.status}
                      </Badge>
                    </div>
                  ))}
                </div>
              )}
            </div>

            <div className="pt-3 border-t border-line flex items-center justify-between">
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
                Close Dossier
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesLeadListPage;
