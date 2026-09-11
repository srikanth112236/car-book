import { useState, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { followUpsApi, leadsApi } from '@/features/leads/api/leads.api';
import {
  useCompleteFollowUp,
  useRescheduleFollowUp,
  useCancelFollowUp,
  useSaveFollowUp,
} from '@/features/leads/hooks/useLeads';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { useToast } from '@/shared/components/feedback/Toast';
import {
  FOLLOWUP_OUTCOME_LABELS,
  nextLeadStatuses,
  type FollowUp,
  type FollowUpOutcome,
  type Lead,
} from '@/features/leads/types';

export function SalesFollowUpsPage() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const can = useCan();
  const toast = useToast();
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed' | 'overdue'>('all');
  const [viewMode, setViewMode] = useState<'table' | 'cards'>('table');
  const [search, setSearch] = useState('');

  // Modals state
  const [selectedFollowUp, setSelectedFollowUp] = useState<FollowUp | null>(null);
  const [completingFollowUp, setCompletingFollowUp] = useState<FollowUp | null>(null);
  const [reschedulingFollowUp, setReschedulingFollowUp] = useState<FollowUp | null>(null);
  const [isSchedulingNew, setIsSchedulingNew] = useState(false);

  // Form states for Complete Modal
  const [outcome, setOutcome] = useState<FollowUpOutcome | ''>('');
  const [outcomeNote, setOutcomeNote] = useState('');
  const [moveToStatus, setMoveToStatus] = useState('');
  const [nextDueAt, setNextDueAt] = useState('');

  // Form states for Reschedule Modal
  const [newDueDate, setNewDueDate] = useState('');
  const [rescheduleNote, setRescheduleNote] = useState('');

  // Form states for New Follow-up Modal
  const [newLeadId, setNewLeadId] = useState('');
  const [newFollowUpDate, setNewFollowUpDate] = useState('');
  const [newFollowUpNote, setNewFollowUpNote] = useState('');

  // Mutations
  const completeMutation = useCompleteFollowUp();
  const rescheduleMutation = useRescheduleFollowUp();
  const cancelMutation = useCancelFollowUp();
  const saveFollowUpMutation = useSaveFollowUp(() => {
    setIsSchedulingNew(false);
    setNewLeadId('');
    setNewFollowUpDate('');
    setNewFollowUpNote('');
  });

  // Fetch follow-ups assigned to this sales rep (enriched with lead info from backend)
  const { data: followUps = [], isLoading, refetch } = useQuery({
    queryKey: ['sales', 'followups', user?._id],
    queryFn: () => followUpsApi.list({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  // Fetch sales rep's assigned leads (for scheduling new follow-ups)
  const { data: leadsData } = useQuery({
    queryKey: ['sales', 'leads', user?._id],
    queryFn: () => leadsApi.allForPipeline({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  const leads = useMemo(() => leadsData?.data || [], [leadsData]);

  const now = new Date();

  // Filtered follow-ups
  const filtered = useMemo(() => {
    return followUps.filter((item) => {
      const isOverdue = new Date(item.dueAt) < now && item.status === 'pending';

      if (statusFilter === 'pending' && item.status !== 'pending') return false;
      if (statusFilter === 'completed' && item.status !== 'completed') return false;
      if (statusFilter === 'overdue' && !isOverdue) return false;

      if (search.trim()) {
        const q = search.toLowerCase();
        const name = (item.lead?.name || '').toLowerCase();
        const phone = (item.lead?.phone || '').toLowerCase();
        const note = (item.note || '').toLowerCase();
        const resultNote = (item.resultNote || '').toLowerCase();
        if (!name.includes(q) && !phone.includes(q) && !note.includes(q) && !resultNote.includes(q)) return false;
      }

      return true;
    });
  }, [followUps, statusFilter, search, now]);

  // Open Complete Modal
  const handleOpenComplete = (fu: FollowUp) => {
    setCompletingFollowUp(fu);
    setOutcome((fu.outcome as FollowUpOutcome) || 'connected');
    setOutcomeNote(fu.resultNote || '');
    setMoveToStatus(fu.lead?.status || '');
    setNextDueAt('');
  };

  // Submit Complete Follow-Up (and sync lead status)
  const handleCompleteSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!completingFollowUp) return;
    if (!outcome) {
      toast('Please select a call outcome', 'danger');
      return;
    }

    completeMutation.mutate(
      {
        id: completingFollowUp._id,
        input: {
          outcome,
          note: outcomeNote.trim() || undefined,
          moveToStatus: moveToStatus && moveToStatus !== completingFollowUp.lead?.status ? moveToStatus : undefined,
          nextDueAt: nextDueAt ? new Date(nextDueAt).toISOString() : undefined,
        },
      },
      {
        onSuccess: () => {
          setCompletingFollowUp(null);
          refetch();
        },
      }
    );
  };

  // Open Reschedule Modal
  const handleOpenReschedule = (fu: FollowUp) => {
    setReschedulingFollowUp(fu);
    setNewDueDate('');
    setRescheduleNote('');
  };

  // Submit Reschedule
  const handleRescheduleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!reschedulingFollowUp || !newDueDate) {
      toast('Please pick a new follow-up date and time', 'danger');
      return;
    }

    rescheduleMutation.mutate(
      {
        id: reschedulingFollowUp._id,
        dueAt: new Date(newDueDate).toISOString(),
        note: rescheduleNote.trim() || undefined,
      },
      {
        onSuccess: () => {
          setReschedulingFollowUp(null);
          refetch();
        },
      }
    );
  };

  // Handle Cancel
  const handleCancelFollowUp = (fu: FollowUp) => {
    if (confirm(`Cancel follow-up for ${fu.lead?.name || 'this prospect'}?`)) {
      cancelMutation.mutate(fu._id, {
        onSuccess: () => refetch(),
      });
    }
  };

  // Submit New Follow-up
  const handleCreateFollowUp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLeadId || !newFollowUpDate) {
      toast('Please select a lead and set a due date', 'danger');
      return;
    }

    saveFollowUpMutation.mutate({
      leadId: newLeadId,
      dueAt: new Date(newFollowUpDate).toISOString(),
      assignedUserId: user?._id,
      note: newFollowUpNote.trim() || undefined,
    });
  };

  return (
    <div className="space-y-6 pb-12">
      {/* Header with Title & Action Controls */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">My Follow-ups Desk</h1>
            <span className="inline-flex items-center rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700 border border-emerald-200">
              ⚡ Real-time Synced with Admin
            </span>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Log call outcomes, advance lead pipeline stages, and manage scheduled check-ins for your assigned prospects.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Button variant="primary" size="sm" onClick={() => setIsSchedulingNew(true)}>
            <Icon name="calendar" className="mr-1.5 h-4 w-4" />
            Schedule Follow-up
          </Button>
          <Button variant="secondary" size="sm" onClick={() => refetch()}>
            <Icon name="refresh" className="mr-1.5 h-4 w-4" />
            Refresh
          </Button>
        </div>
      </div>

      {/* Tabs & Search */}
      <Card className="p-4">
        <div className="flex flex-col sm:flex-row gap-4 justify-between items-center">
          <div className="flex gap-1.5 p-1 bg-slate-100 rounded-lg w-full sm:w-auto">
            {(['all', 'pending', 'overdue', 'completed'] as const).map((tab) => {
              const overdueCount = followUps.filter((f) => new Date(f.dueAt) < now && f.status === 'pending').length;
              return (
                <button
                  key={tab}
                  type="button"
                  onClick={() => setStatusFilter(tab)}
                  className={`px-3.5 py-1.5 text-xs font-semibold rounded-md capitalize transition-all ${
                    statusFilter === tab
                      ? 'bg-white text-ink shadow-xs'
                      : 'text-ink-mute hover:text-ink'
                  }`}
                >
                  {tab}
                  {tab === 'overdue' && overdueCount > 0 && (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] bg-rose-100 text-rose-700 font-bold">
                      {overdueCount}
                    </span>
                  )}
                  {tab === 'pending' && (
                    <span className="ml-1.5 px-1.5 py-0.2 rounded-full text-[10px] bg-amber-100 text-amber-800 font-bold">
                      {followUps.filter((f) => f.status === 'pending').length}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <div className="flex flex-col sm:flex-row items-center gap-3 w-full sm:w-auto">
            <div className="relative w-full sm:w-72">
              <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
              <input
                type="text"
                placeholder="Search lead, phone, notes..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="w-full pl-9 pr-4 py-1.5 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            {/* View Mode Toggle */}
            <div className="flex items-center p-1 bg-slate-100 rounded-lg shrink-0">
              <button
                type="button"
                onClick={() => setViewMode('table')}
                className={`px-2.5 py-1 text-xs font-semibold rounded flex items-center gap-1.5 transition-all ${
                  viewMode === 'table' ? 'bg-white text-brand-700 shadow-xs' : 'text-ink-mute hover:text-ink'
                }`}
                title="Table View"
              >
                <Icon name="reports" className="h-3.5 w-3.5" />
                Table
              </button>
              <button
                type="button"
                onClick={() => setViewMode('cards')}
                className={`px-2.5 py-1 text-xs font-semibold rounded flex items-center gap-1.5 transition-all ${
                  viewMode === 'cards' ? 'bg-white text-brand-700 shadow-xs' : 'text-ink-mute hover:text-ink'
                }`}
                title="Cards Grid View"
              >
                <Icon name="dashboard" className="h-3.5 w-3.5" />
                Cards
              </button>
            </div>
          </div>
        </div>
      </Card>

      {/* Follow-up Tasks Content */}
      {isLoading ? (
        <div className="p-12 text-center text-sm text-ink-mute">Loading follow-ups desk...</div>
      ) : filtered.length === 0 ? (
        <Card className="p-12 text-center text-ink-mute">
          <Icon name="checkCircle" className="mx-auto h-10 w-10 text-emerald-400 mb-2" />
          <p className="font-semibold text-ink text-sm">No follow-ups found in this view.</p>
          <p className="text-xs text-ink-mute mt-1">Check other tabs or schedule a new task above.</p>
        </Card>
      ) : viewMode === 'table' ? (
        /* TABLE VIEW WITH INTERACTIVE ROW CLICK MODAL */
        <Card className="p-0 overflow-hidden shadow-xs border border-line">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-ink">
              <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
                <tr>
                  <th className="px-4 py-3">Lead & Contact</th>
                  <th className="px-4 py-3">Lead Stage</th>
                  <th className="px-4 py-3">Trip / Preferences</th>
                  <th className="px-4 py-3">Scheduled Due</th>
                  <th className="px-4 py-3">Task Agenda / Note</th>
                  <th className="px-4 py-3">Status</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line/70">
                {filtered.map((item) => {
                  const isOverdue = new Date(item.dueAt) < now && item.status === 'pending';
                  const lead = item.lead;

                  return (
                    <tr
                      key={item._id}
                      onClick={() => setSelectedFollowUp(item)}
                      className={`hover:bg-slate-50/90 transition-colors cursor-pointer ${
                        item.status === 'completed'
                          ? 'bg-emerald-50/10'
                          : isOverdue
                          ? 'bg-rose-50/20'
                          : ''
                      }`}
                    >
                      {/* Lead & Contact */}
                      <td className="px-4 py-3">
                        <div className="font-bold text-ink text-sm hover:text-brand-600 transition-colors">
                          {lead?.name || 'Inquiry Prospect'}
                        </div>
                        <div className="text-[11px] text-ink-mute mt-0.5 flex items-center gap-2">
                          <span className="font-mono text-brand-700 font-semibold">{lead?.leadNumber || 'LD-—'}</span>
                          {lead?.phone && <span>· 📞 {lead.phone}</span>}
                        </div>
                      </td>

                      {/* Lead Stage Badge */}
                      <td className="px-4 py-3">
                        {lead?.status ? (
                          <StatusBadge status={lead.status} />
                        ) : (
                          <span className="text-ink-mute">—</span>
                        )}
                      </td>

                      {/* Trip / Preferences */}
                      <td className="px-4 py-3">
                        <div className="font-medium text-ink">
                          {lead?.vehicleCategory || 'General Vehicle'}
                        </div>
                        <div className="text-[11px] text-ink-mute mt-0.5">
                          {lead?.tripType || 'Rental'}
                          {lead?.estimatedValue ? (
                            <span className="ml-1.5 font-semibold text-emerald-700">
                              · ₹{lead.estimatedValue.toLocaleString()}
                            </span>
                          ) : null}
                        </div>
                      </td>

                      {/* Scheduled Due */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <div className={`font-semibold ${isOverdue ? 'text-rose-600' : 'text-ink'}`}>
                          {new Date(item.dueAt).toLocaleDateString(undefined, {
                            month: 'short',
                            day: 'numeric',
                            year: 'numeric',
                          })}
                        </div>
                        <div className="text-[11px] text-ink-mute">
                          {new Date(item.dueAt).toLocaleTimeString(undefined, {
                            hour: '2-digit',
                            minute: '2-digit',
                          })}
                        </div>
                      </td>

                      {/* Task Agenda / Note */}
                      <td className="px-4 py-3 max-w-xs">
                        <div className="line-clamp-2 text-ink-soft">
                          {item.note || 'Scheduled inquiry follow-up'}
                        </div>
                        {item.status === 'completed' && item.resultNote && (
                          <div className="text-[11px] text-emerald-700 mt-1 line-clamp-1">
                            ✓ {item.resultNote}
                          </div>
                        )}
                      </td>

                      {/* Status */}
                      <td className="px-4 py-3 whitespace-nowrap">
                        <Badge tone={item.status === 'completed' ? 'ok' : isOverdue ? 'danger' : 'warn'}>
                          {item.status === 'completed' ? 'Completed' : isOverdue ? 'Overdue' : 'Pending Call'}
                        </Badge>
                      </td>

                      {/* Actions */}
                      <td className="px-4 py-3 text-right whitespace-nowrap" onClick={(e) => e.stopPropagation()}>
                        <div className="flex items-center justify-end gap-1.5">
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => setSelectedFollowUp(item)}
                            title="View Full Details"
                          >
                            Details
                          </Button>
                          {item.status === 'pending' ? (
                            <>
                              <Button
                                variant="primary"
                                size="sm"
                                onClick={() => handleOpenComplete(item)}
                              >
                                Log Call
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => handleOpenReschedule(item)}
                              >
                                Reschedule
                              </Button>
                            </>
                          ) : (
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => handleOpenComplete(item)}
                            >
                              Update
                            </Button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </Card>
      ) : (
        /* CARDS VIEW WITH INTERACTIVE CLICK */
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {filtered.map((item) => {
            const isOverdue = new Date(item.dueAt) < now && item.status === 'pending';
            const lead = item.lead;

            return (
              <Card
                key={item._id}
                onClick={() => setSelectedFollowUp(item)}
                className={`border-l-4 transition-all shadow-xs hover:shadow-md cursor-pointer ${
                  item.status === 'completed'
                    ? 'border-l-emerald-500 bg-emerald-50/20'
                    : isOverdue
                    ? 'border-l-rose-500 bg-rose-50/20'
                    : 'border-l-amber-500 bg-white'
                }`}
              >
                <div className="flex flex-col justify-between h-full gap-3">
                  <div>
                    {/* Header with Lead Name & Lead Stage Sync Badge */}
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <div className="flex items-center gap-2">
                          <h4 className="font-bold text-sm text-ink hover:text-brand-600 transition-colors">
                            {lead?.name || 'Inquiry Prospect'}
                          </h4>
                          {lead?.status && (
                            <span className="flex items-center gap-1">
                              <span className="text-[11px] text-ink-mute">Stage:</span>
                              <StatusBadge status={lead.status} />
                            </span>
                          )}
                        </div>
                        <div className="text-xs text-ink-mute mt-1 flex flex-wrap gap-2 items-center">
                          {lead?.phone && (
                            <a
                              href={`tel:${lead.phone}`}
                              onClick={(e) => e.stopPropagation()}
                              className="text-brand-600 hover:underline font-medium"
                            >
                              📞 {lead.phone}
                            </a>
                          )}
                          {lead?.vehicleCategory && (
                            <span className="bg-slate-100 text-slate-800 px-1.5 py-0.2 rounded text-[11px]">
                              🚗 {lead.vehicleCategory}
                            </span>
                          )}
                          {lead?.estimatedValue ? (
                            <span className="text-emerald-700 font-semibold text-[11px]">
                              ₹{lead.estimatedValue.toLocaleString()}
                            </span>
                          ) : null}
                        </div>
                      </div>

                      <Badge tone={item.status === 'completed' ? 'ok' : isOverdue ? 'danger' : 'warn'}>
                        {item.status === 'completed' ? 'Completed' : isOverdue ? 'Overdue' : 'Pending Call'}
                      </Badge>
                    </div>

                    {/* Follow-up Note */}
                    <div className="mt-3 p-3 bg-slate-50/80 border border-line rounded-lg text-xs text-ink">
                      <span className="font-semibold block text-[11px] text-ink-mute uppercase tracking-wider mb-1">
                        Task Objective
                      </span>
                      {item.note || 'Scheduled inquiry follow-up'}
                    </div>

                    {/* Result Note if Completed */}
                    {item.status === 'completed' && (
                      <div className="mt-2 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-xs text-emerald-950">
                        <div className="flex items-center justify-between font-bold mb-1">
                          <span>
                            Outcome: {FOLLOWUP_OUTCOME_LABELS[item.outcome as FollowUpOutcome] || item.outcome || 'Call logged'}
                          </span>
                          {item.completedAt && (
                            <span className="text-[10px] text-emerald-700 font-normal">
                              Logged: {new Date(item.completedAt).toLocaleDateString()}
                            </span>
                          )}
                        </div>
                        {item.resultNote && <p className="text-emerald-900 mt-0.5">{item.resultNote}</p>}
                      </div>
                    )}
                  </div>

                  {/* Footer & Interactive Action Controls */}
                  <div className="pt-3 border-t border-line/70 flex flex-wrap items-center justify-between gap-2" onClick={(e) => e.stopPropagation()}>
                    <span className="text-xs text-ink-mute flex items-center gap-1 font-medium">
                      ⏰ Due:{' '}
                      {new Date(item.dueAt).toLocaleString(undefined, {
                        month: 'short',
                        day: 'numeric',
                        hour: '2-digit',
                        minute: '2-digit',
                      })}
                    </span>

                    <div className="flex items-center gap-1.5">
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => setSelectedFollowUp(item)}
                      >
                        Details
                      </Button>
                      {item.status === 'pending' ? (
                        <>
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => handleOpenComplete(item)}
                          >
                            <Icon name="checkCircle" className="mr-1 h-3.5 w-3.5" />
                            Log Call
                          </Button>
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => handleOpenReschedule(item)}
                          >
                            Reschedule
                          </Button>
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleCancelFollowUp(item)}
                          >
                            Cancel
                          </Button>
                        </>
                      ) : (
                        <Button
                          variant="secondary"
                          size="sm"
                          onClick={() => handleOpenComplete(item)}
                        >
                          Update Outcome
                        </Button>
                      )}
                    </div>
                  </div>
                </div>
              </Card>
            );
          })}
        </div>
      )}

      {/* Complete Follow-Up Modal (With Lead Status Syncing) */}
      {completingFollowUp && (
        <Modal
          open={!!completingFollowUp}
          onClose={() => setCompletingFollowUp(null)}
          title="Record Call Outcome & Sync Lead Status"
        >
          <form onSubmit={handleCompleteSubmit} className="space-y-4 max-h-[80vh] overflow-y-auto pr-1">
            {/* Lead Context Banner */}
            <div className="p-3.5 bg-slate-50 border border-line rounded-lg text-xs space-y-1">
              <div className="flex items-center justify-between">
                <span className="font-bold text-ink text-sm">
                  {completingFollowUp.lead?.name || 'Inquiry Prospect'}
                </span>
                <div className="flex items-center gap-1">
                  <span className="text-ink-mute">Current Stage:</span>
                  <StatusBadge status={completingFollowUp.lead?.status || 'New'} />
                </div>
              </div>
              <div className="text-ink-mute">
                📞 {completingFollowUp.lead?.phone || 'No phone'} · 🚗 {completingFollowUp.lead?.vehicleCategory || 'General'}
              </div>
              {completingFollowUp.note && (
                <div className="text-ink-soft text-[11px] pt-1">
                  <strong>Agenda:</strong> {completingFollowUp.note}
                </div>
              )}
            </div>

            {/* Call Outcome Selection */}
            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Call Outcome <span className="text-rose-600">*</span>
              </label>
              <select
                value={outcome}
                onChange={(e) => setOutcome(e.target.value as FollowUpOutcome)}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">-- Choose Call Outcome --</option>
                {Object.entries(FOLLOWUP_OUTCOME_LABELS).map(([val, label]) => (
                  <option key={val} value={val}>
                    {label}
                  </option>
                ))}
              </select>
            </div>

            {/* Outcome Notes */}
            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Discussion Summary / Result Note
              </label>
              <textarea
                rows={3}
                value={outcomeNote}
                onChange={(e) => setOutcomeNote(e.target.value)}
                placeholder="What did the customer say? Specify requested itinerary, budget concerns, or required vehicle specs..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            {/* Synchronize Lead Pipeline Stage */}
            <div className="p-3 bg-brand-50/70 border border-brand-200 rounded-lg space-y-2">
              <div className="flex items-center justify-between">
                <label className="block text-xs font-bold text-brand-950">
                  Update & Synchronize Lead Pipeline Stage
                </label>
                <span className="text-[10px] text-brand-700 font-semibold uppercase">
                  Syncs with Admin
                </span>
              </div>
              <p className="text-[11px] text-brand-900 leading-tight">
                Advancing the stage updates the lead immediately in the shared tenant pipeline so administrators and managers see the progress in real time.
              </p>
              <select
                value={moveToStatus}
                onChange={(e) => setMoveToStatus(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-brand-300 bg-white text-ink font-semibold focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">
                  Keep in current stage ({completingFollowUp.lead?.status || 'New'})
                </option>
                {nextLeadStatuses(completingFollowUp.lead?.status || 'New').map((s) => (
                  <option key={s} value={s}>
                    Advance to: {s}
                  </option>
                ))}
              </select>
            </div>

            {/* Optional Chained Next Follow-up */}
            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Schedule Next Follow-up (Optional)
              </label>
              <input
                type="datetime-local"
                value={nextDueAt}
                onChange={(e) => setNextDueAt(e.target.value)}
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
              <span className="text-[10px] text-ink-mute mt-0.5 block">
                Automatically schedules a next reminder without leaving this page.
              </span>
            </div>

            {/* Modal Actions */}
            <div className="pt-3 border-t border-line flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setCompletingFollowUp(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={completeMutation.isPending}
              >
                {completeMutation.isPending ? 'Synchronizing...' : 'Save & Sync Lead Stage'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Reschedule Modal */}
      {reschedulingFollowUp && (
        <Modal
          open={!!reschedulingFollowUp}
          onClose={() => setReschedulingFollowUp(null)}
          title="Reschedule Follow-up"
        >
          <form onSubmit={handleRescheduleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                New Due Date & Time <span className="text-rose-600">*</span>
              </label>
              <input
                type="datetime-local"
                value={newDueDate}
                onChange={(e) => setNewDueDate(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Reschedule Reason / Note
              </label>
              <textarea
                rows={2}
                value={rescheduleNote}
                onChange={(e) => setRescheduleNote(e.target.value)}
                placeholder="Why is this follow-up being moved? (e.g. Customer requested call after 6 PM)"
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="pt-3 border-t border-line flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setReschedulingFollowUp(null)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={rescheduleMutation.isPending}
              >
                {rescheduleMutation.isPending ? 'Rescheduling...' : 'Confirm New Date'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* Schedule New Follow-up Modal */}
      {isSchedulingNew && (
        <Modal
          open={isSchedulingNew}
          onClose={() => setIsSchedulingNew(false)}
          title="Schedule New Lead Follow-up"
        >
          <form onSubmit={handleCreateFollowUp} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Select Assigned Lead <span className="text-rose-600">*</span>
              </label>
              <select
                value={newLeadId}
                onChange={(e) => setNewLeadId(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              >
                <option value="">-- Choose Assigned Lead --</option>
                {leads.map((l) => (
                  <option key={l._id} value={l._id}>
                    {l.name} ({l.phone} - Stage: {l.status})
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Follow-up Date & Time <span className="text-rose-600">*</span>
              </label>
              <input
                type="datetime-local"
                value={newFollowUpDate}
                onChange={(e) => setNewFollowUpDate(e.target.value)}
                required
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink font-medium focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-ink mb-1">
                Agenda / Note
              </label>
              <textarea
                rows={2}
                value={newFollowUpNote}
                onChange={(e) => setNewFollowUpNote(e.target.value)}
                placeholder="Call to follow up on rental quote, confirm dates, or discuss package options..."
                className="w-full px-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
              />
            </div>

            <div className="pt-3 border-t border-line flex justify-end gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={() => setIsSchedulingNew(false)}
              >
                Cancel
              </Button>
              <Button
                type="submit"
                variant="primary"
                size="sm"
                disabled={saveFollowUpMutation.isPending}
              >
                {saveFollowUpMutation.isPending ? 'Scheduling...' : 'Schedule Follow-up'}
              </Button>
            </div>
          </form>
        </Modal>
      )}

      {/* IN-DEPTH FOLLOW-UP & LEAD DOSSIER MODAL */}
      {selectedFollowUp && (
        <Modal
          open={!!selectedFollowUp}
          onClose={() => setSelectedFollowUp(null)}
          title={`Follow-up Dossier: ${selectedFollowUp.lead?.name || 'Inquiry Prospect'}`}
        >
          <div className="space-y-5 max-h-[80vh] overflow-y-auto pr-1">
            {/* Context Status Banner */}
            <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 bg-slate-50 border border-line rounded-lg">
              <div>
                <span className="text-xs text-ink-mute block">Current Lead Pipeline Stage</span>
                <span className="text-base font-black text-ink">
                  {selectedFollowUp.lead?.status || 'New'}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <Badge
                  tone={
                    selectedFollowUp.status === 'completed'
                      ? 'ok'
                      : new Date(selectedFollowUp.dueAt) < now
                      ? 'danger'
                      : 'warn'
                  }
                >
                  Task: {selectedFollowUp.status === 'completed' ? 'Completed' : new Date(selectedFollowUp.dueAt) < now ? 'Overdue' : 'Pending Call'}
                </Badge>
                {selectedFollowUp.lead?.priority && (
                  <Badge
                    tone={
                      selectedFollowUp.lead.priority === 'Urgent' || selectedFollowUp.lead.priority === 'High'
                        ? 'danger'
                        : selectedFollowUp.lead.priority === 'Medium'
                        ? 'warn'
                        : 'neutral'
                    }
                  >
                    Priority: {selectedFollowUp.lead.priority}
                  </Badge>
                )}
              </div>
            </div>

            {/* Client & Travel Details */}
            <div>
              <h4 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">
                Customer & Lead Specifications
              </h4>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-3 text-xs">
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Lead Number</span>
                  <span className="font-mono font-bold text-brand-700 mt-0.5 block">
                    {selectedFollowUp.lead?.leadNumber || 'LD-—'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Contact Phone</span>
                  <span className="font-bold text-ink mt-0.5 block">
                    {selectedFollowUp.lead?.phone ? (
                      <a href={`tel:${selectedFollowUp.lead.phone}`} className="text-brand-600 hover:underline">
                        📞 {selectedFollowUp.lead.phone}
                      </a>
                    ) : (
                      '—'
                    )}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Email Address</span>
                  <span className="font-bold text-ink mt-0.5 block truncate">
                    {selectedFollowUp.lead?.email || '—'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Vehicle Class</span>
                  <span className="font-bold text-ink mt-0.5 block">
                    🚗 {selectedFollowUp.lead?.vehicleCategory || 'Not specified'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Trip Type</span>
                  <span className="font-bold text-ink mt-0.5 block">
                    {selectedFollowUp.lead?.tripType || 'Rental'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Estimated Value</span>
                  <span className="font-bold text-emerald-700 mt-0.5 block">
                    {selectedFollowUp.lead?.estimatedValue
                      ? `₹${selectedFollowUp.lead.estimatedValue.toLocaleString()}`
                      : '—'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line col-span-2 sm:col-span-1">
                  <span className="text-ink-mute block text-[11px]">Pickup Location</span>
                  <span className="font-medium text-ink mt-0.5 block truncate">
                    {selectedFollowUp.lead?.pickup || '—'}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line col-span-2 sm:col-span-2">
                  <span className="text-ink-mute block text-[11px]">Destination / Drop</span>
                  <span className="font-medium text-ink mt-0.5 block truncate">
                    {selectedFollowUp.lead?.drop || '—'}
                  </span>
                </div>
              </div>
            </div>

            {/* Task Information */}
            <div>
              <h4 className="text-xs font-bold text-ink uppercase tracking-wider mb-2">
                Follow-up Task Details
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Scheduled Due Date</span>
                  <span className="font-bold text-brand-700 mt-0.5 block">
                    ⏰ {new Date(selectedFollowUp.dueAt).toLocaleString(undefined, {
                      dateStyle: 'medium',
                      timeStyle: 'short',
                    })}
                  </span>
                </div>
                <div className="p-3 rounded bg-white border border-line">
                  <span className="text-ink-mute block text-[11px]">Task Status</span>
                  <span className="font-bold capitalize mt-0.5 block text-ink">
                    {selectedFollowUp.status}
                  </span>
                </div>
              </div>

              {/* Task Objective / Note */}
              <div className="mt-3 p-3.5 bg-slate-50 border border-line rounded-lg text-xs">
                <span className="font-semibold block text-[11px] text-ink-mute uppercase tracking-wider mb-1">
                  Task Agenda / Instructions
                </span>
                <p className="text-ink whitespace-pre-wrap">
                  {selectedFollowUp.note || 'No specific agenda specified.'}
                </p>
              </div>

              {/* Completion Results if Completed */}
              {selectedFollowUp.status === 'completed' && (
                <div className="mt-3 p-3.5 bg-emerald-50 border border-emerald-200 rounded-lg text-xs space-y-1.5 text-emerald-950">
                  <div className="flex items-center justify-between">
                    <span className="font-bold">
                      Call Outcome: {FOLLOWUP_OUTCOME_LABELS[selectedFollowUp.outcome as FollowUpOutcome] || selectedFollowUp.outcome || 'Logged'}
                    </span>
                    {selectedFollowUp.completedAt && (
                      <span className="text-[11px] text-emerald-700">
                        {new Date(selectedFollowUp.completedAt).toLocaleString()}
                      </span>
                    )}
                  </div>
                  {selectedFollowUp.resultNote && (
                    <p className="text-emerald-900 pt-1 border-t border-emerald-200/60 whitespace-pre-wrap">
                      {selectedFollowUp.resultNote}
                    </p>
                  )}
                </div>
              )}
            </div>

            {/* Modal Actions */}
            <div className="pt-3 border-t border-line flex flex-wrap items-center justify-between gap-2">
              <div>
                {can('quotes.create') && selectedFollowUp.lead?._id && (
                  <Button
                    variant="secondary"
                    size="sm"
                    className="border-brand-300 text-brand-700 hover:bg-brand-50 font-semibold"
                    onClick={() => {
                      navigate(`/sales/quotes/new?leadId=${selectedFollowUp.lead?._id}`);
                    }}
                  >
                    Generate Quote
                  </Button>
                )}
              </div>

              <div className="flex items-center gap-2">
                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => setSelectedFollowUp(null)}
                >
                  Close
                </Button>
                {selectedFollowUp.status === 'pending' ? (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        const fu = selectedFollowUp;
                        setSelectedFollowUp(null);
                        handleOpenReschedule(fu);
                      }}
                    >
                      Reschedule
                    </Button>
                    <Button
                      type="button"
                      variant="primary"
                      size="sm"
                      onClick={() => {
                        const fu = selectedFollowUp;
                        setSelectedFollowUp(null);
                        handleOpenComplete(fu);
                      }}
                    >
                      <Icon name="checkCircle" className="mr-1 h-3.5 w-3.5" />
                      Log Call / Advance Stage
                    </Button>
                  </>
                ) : (
                  <Button
                    type="button"
                    variant="primary"
                    size="sm"
                    onClick={() => {
                      const fu = selectedFollowUp;
                      setSelectedFollowUp(null);
                      handleOpenComplete(fu);
                    }}
                  >
                    Update Outcome
                  </Button>
                )}
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
export default SalesFollowUpsPage;
