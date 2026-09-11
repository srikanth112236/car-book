import { useState, useMemo } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useAuthStore } from '@/app/store';
import { useCan } from '@/app/permissions';
import { leadsApi, followUpsApi } from '@/features/leads/api/leads.api';
import { bookingsApi } from '@/features/bookings/api/bookings.api';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Modal } from '@/shared/components/ui/Modal';
import { Lead } from '@/features/leads/types';
import { Booking } from '@/features/bookings/types';

export function SalesDashboardPage() {
  const user = useAuthStore((s) => s.user);
  const navigate = useNavigate();
  const can = useCan();
  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);

  // 1. Fetch leads for this sales rep
  const { data: leadsData, isLoading: leadsLoading } = useQuery({
    queryKey: ['sales', 'leads', user?._id],
    queryFn: () => leadsApi.allForPipeline({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  const leads = useMemo(() => leadsData?.data || [], [leadsData]);

  // 2. Fetch follow-ups for this sales rep
  const { data: followUps = [], isLoading: followUpsLoading } = useQuery({
    queryKey: ['sales', 'followups', user?._id],
    queryFn: () => followUpsApi.list({ assignedUserId: user?._id }),
    enabled: !!user?._id,
  });

  // 3. Fetch bookings originating from user's leads
  const leadIds = useMemo(() => leads.map((l) => l._id), [leads]);
  const { data: bookingsData } = useQuery({
    queryKey: ['sales', 'bookings', leadIds],
    queryFn: () => (leadIds.length > 0 ? bookingsApi.all(undefined, undefined, undefined, leadIds) : Promise.resolve({ success: true, data: [] as Booking[], meta: { total: 0, page: 1, limit: 200, pages: 0 } })),
    enabled: leadIds.length > 0,
  });

  const bookings = useMemo(() => bookingsData?.data || [], [bookingsData]);

  // Performance calculations
  const totalAssigned = leads.length;
  const newLeads = useMemo(() => leads.filter((l) => l.status === 'New'), [leads]);
  const contactedLeads = useMemo(() => leads.filter((l) => ['Contacted', 'Qualified', 'Quote Sent', 'Negotiation'].includes(l.status)), [leads]);
  const wonLeads = useMemo(() => leads.filter((l) => ['Confirmed', 'Won', 'Converted'].includes(l.status as string)), [leads]);
  const lostLeads = useMemo(() => leads.filter((l) => ['Lost', 'Cancelled'].includes(l.status as string)), [leads]);

  // Closing Ratio: Won / (Won + Lost) or Won / Total if no closed deals yet
  const closedDeals = wonLeads.length + lostLeads.length;
  const closingRatio = totalAssigned > 0
    ? closedDeals > 0
      ? Math.round((wonLeads.length / closedDeals) * 100)
      : Math.round((wonLeads.length / totalAssigned) * 100)
    : 0;

  // Potential pipeline value
  const pipelineValue = useMemo(() => {
    return leads
      .filter((l) => !['Confirmed', 'Lost', 'Cancelled', 'Won'].includes(l.status as string))
      .reduce((sum, l) => sum + (Number(l.estimatedValue) || 0), 0);
  }, [leads]);

  // Won pipeline revenue
  const wonValue = useMemo(() => {
    return wonLeads.reduce((sum, l) => sum + (Number(l.estimatedValue) || 0), 0);
  }, [wonLeads]);

  // Overdue follow-ups
  const now = new Date();
  const pendingFollowUps = followUps.filter((f) => f.status === 'pending');
  const overdueFollowUps = pendingFollowUps.filter((f) => new Date(f.dueAt) < now);
  const todayFollowUps = pendingFollowUps.filter((f) => {
    const d = new Date(f.dueAt);
    return d.toDateString() === now.toDateString() && d >= now;
  });

  // Pipeline stage distribution
  const STAGES = [
    { key: 'New', label: 'New Inquiries', color: 'bg-blue-500', text: 'text-blue-700', bg: 'bg-blue-50', count: newLeads.length },
    { key: 'Contacted', label: 'Contacted', color: 'bg-amber-500', text: 'text-amber-700', bg: 'bg-amber-50', count: leads.filter((l) => l.status === 'Contacted').length },
    { key: 'Qualified', label: 'Qualified', color: 'bg-indigo-500', text: 'text-indigo-700', bg: 'bg-indigo-50', count: leads.filter((l) => l.status === 'Qualified').length },
    { key: 'Proposal', label: 'Quote / Proposal', color: 'bg-purple-500', text: 'text-purple-700', bg: 'bg-purple-50', count: leads.filter((l) => ['Quote Sent', 'Negotiation'].includes(l.status)).length },
    { key: 'Won', label: 'Confirmed / Won', color: 'bg-emerald-500', text: 'text-emerald-700', bg: 'bg-emerald-50', count: wonLeads.length },
    { key: 'Lost', label: 'Lost / Closed', color: 'bg-rose-500', text: 'text-rose-700', bg: 'bg-rose-50', count: lostLeads.length },
  ];

  return (
    <div className="space-y-6 pb-12">
      {/* Header with greeting and portal badge */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-ink">
              Sales Executive Dashboard
            </h1>
            <span className="inline-flex items-center rounded-full bg-brand-50 px-2.5 py-0.5 text-xs font-semibold text-brand-700 border border-brand-200">
              Sales Rep Portal
            </span>
          </div>
          <p className="text-sm text-ink-mute mt-1">
            Welcome back, <span className="font-semibold text-ink">{user?.name || user?.email}</span>. Here is your personalized pipeline, active follow-ups, and sales conversion metrics.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <Link
            to="/sales/pipeline"
            className="inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-semibold h-9 px-3 border border-line bg-surface text-ink hover:border-brand-500 hover:text-brand-700 transition-colors"
          >
            <Icon name="kanban" className="mr-1 h-4 w-4 text-brand-600" />
            View Pipeline
          </Link>
          <Link
            to="/sales/leads"
            className="inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-semibold h-9 px-3 bg-brand-600 text-white hover:bg-brand-700 transition-colors"
          >
            <Icon name="leads" className="mr-1 h-4 w-4" />
            My Assigned Leads
          </Link>
        </div>
      </div>

      {/* KPI Metric Cards */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-6">
        {/* Total Assigned */}
        <Card className="border-l-4 border-l-brand-600 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>My Assigned Leads</span>
            <Icon name="leads" className="h-4 w-4 text-brand-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-ink">{leadsLoading ? '...' : totalAssigned}</span>
            <span className="text-xs text-ink-soft">Active in roster</span>
          </div>
          <div className="mt-2 text-[11px] text-ink-mute">
            {newLeads.length} new inquiries awaiting call
          </div>
        </Card>

        {/* Contacted / In Progress */}
        <Card className="border-l-4 border-l-amber-500 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>Engaged / Contacted</span>
            <Icon name="phone" className="h-4 w-4 text-amber-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-ink">{leadsLoading ? '...' : contactedLeads.length}</span>
            <span className="text-xs text-amber-700 font-medium">In discussion</span>
          </div>
          <div className="mt-2 text-[11px] text-ink-mute">
            Actively nurtured leads
          </div>
        </Card>

        {/* Won / Closed Deals */}
        <Card className="border-l-4 border-l-emerald-600 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>Won Deals</span>
            <Icon name="checkCircle" className="h-4 w-4 text-emerald-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-emerald-700">{leadsLoading ? '...' : wonLeads.length}</span>
            <span className="text-xs text-emerald-600 font-medium">Closed</span>
          </div>
          <div className="mt-2 text-[11px] text-emerald-800 font-semibold">
            ₹{wonValue.toLocaleString()} booked
          </div>
        </Card>

        {/* Closing Ratio */}
        <Card className="border-l-4 border-l-teal-600 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>Closing Ratio</span>
            <Icon name="trendUp" className="h-4 w-4 text-teal-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-teal-700">{leadsLoading ? '...' : `${closingRatio}%`}</span>
            <span className="text-xs text-teal-600 font-medium">Win rate</span>
          </div>
          <div className="mt-2 text-[11px] text-ink-mute">
            {wonLeads.length} won vs {lostLeads.length} lost
          </div>
        </Card>

        {/* Pipeline Potential */}
        <Card className="border-l-4 border-l-indigo-600 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>Open Pipeline</span>
            <Icon name="dollar" className="h-4 w-4 text-indigo-600" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-indigo-700">
              ₹{pipelineValue >= 1000 ? `${(pipelineValue / 1000).toFixed(1)}k` : pipelineValue}
            </span>
            <span className="text-xs text-indigo-600 font-medium">Potential</span>
          </div>
          <div className="mt-2 text-[11px] text-ink-mute">
            From {leads.length - wonLeads.length - lostLeads.length} open leads
          </div>
        </Card>

        {/* Actionable Follow-ups */}
        <Card className="border-l-4 border-l-rose-500 p-4">
          <div className="flex items-center justify-between text-ink-mute text-xs font-medium uppercase tracking-wider">
            <span>Pending Calls</span>
            <Icon name="clock" className="h-4 w-4 text-rose-500" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-2xl font-black text-rose-600">{followUpsLoading ? '...' : pendingFollowUps.length}</span>
            <span className="text-xs text-rose-700 font-medium">Tasks</span>
          </div>
          <div className="mt-2 text-[11px] font-medium text-rose-600">
            {overdueFollowUps.length > 0 ? `⚠️ ${overdueFollowUps.length} overdue` : `${todayFollowUps.length} scheduled today`}
          </div>
        </Card>
      </div>

      {/* Visual Pipeline Funnel & Stage Breakdown */}
      <Card className="p-5">
        <div className="pb-3 border-b border-line/60 flex items-center justify-between">
          <div>
            <CardTitle>Personal Lead Pipeline Funnel</CardTitle>
            <CardDescription>
              Real-time distribution of your assigned prospects across the sales journey
            </CardDescription>
          </div>
          <Link to="/sales/pipeline" className="text-xs font-semibold text-brand-600 hover:text-brand-700 flex items-center gap-1">
            Open Kanban Board <Icon name="chevronRight" className="h-3.5 w-3.5" />
          </Link>
        </div>

        <div className="pt-4">
          {/* Progress bar representing proportions */}
          <div className="h-3 w-full rounded-full bg-slate-100 flex overflow-hidden shadow-inner">
            {STAGES.map((s) => {
              const pct = totalAssigned > 0 ? (s.count / totalAssigned) * 100 : 0;
              if (pct === 0) return null;
              return (
                <div
                  key={s.key}
                  style={{ width: `${pct}%` }}
                  className={`${s.color} transition-all duration-300`}
                  title={`${s.label}: ${s.count} (${pct.toFixed(0)}%)`}
                />
              );
            })}
          </div>

          {/* Detailed Stage Pills */}
          <div className="mt-4 grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            {STAGES.map((s) => (
              <div key={s.key} className={`rounded-lg p-3 border border-line/70 ${s.bg}`}>
                <div className="flex items-center justify-between">
                  <span className={`text-xs font-semibold ${s.text}`}>{s.label}</span>
                  <span className={`text-sm font-black ${s.text}`}>{s.count}</span>
                </div>
                <div className="mt-1 text-[11px] text-ink-mute">
                  {totalAssigned > 0 ? `${Math.round((s.count / totalAssigned) * 100)}% of total` : '0%'}
                </div>
              </div>
            ))}
          </div>
        </div>
      </Card>

      {/* Two Column Layout: Newly Assigned Leads & Today's Follow-ups Desk */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Left Column: Newly Assigned Inquiries */}
        <Card className="p-0 flex flex-col overflow-hidden">
          <div className="p-4 border-b border-line/60 flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-bold text-ink flex items-center gap-2">
                <Icon name="bell" className="h-4 w-4 text-brand-600" />
                Newly Assigned Inquiries
              </CardTitle>
              <CardDescription className="text-xs">
                Recently delegated prospects requiring immediate initial contact
              </CardDescription>
            </div>
            <Link to="/sales/leads" className="text-xs font-semibold text-brand-600 hover:text-brand-700">
              View All ({leads.length})
            </Link>
          </div>

          <div className="flex-1 overflow-x-auto">
            {leadsLoading ? (
              <div className="p-8 text-center text-sm text-ink-mute">Loading assigned leads...</div>
            ) : leads.length === 0 ? (
              <div className="p-8 text-center text-sm text-ink-mute">
                <Icon name="leads" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                No leads currently assigned to you.
              </div>
            ) : (
              <div className="divide-y divide-line/70">
                {leads.slice(0, 6).map((lead) => (
                  <div
                    key={lead._id}
                    onClick={() => setSelectedLead(lead)}
                    className="p-3.5 hover:bg-slate-50/80 cursor-pointer transition-colors flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-ink truncate">{lead.name}</span>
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
                        <StatusBadge status={lead.status} />
                      </div>
                      <div className="mt-1 flex items-center gap-3 text-xs text-ink-mute">
                        <span>📞 {lead.phone}</span>
                        {lead.vehicleCategory && <span>🚗 {lead.vehicleCategory}</span>}
                        {lead.tripType && <span>🛣️ {lead.tripType}</span>}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="text-xs font-bold text-ink">
                        {lead.estimatedValue ? `₹${lead.estimatedValue.toLocaleString()}` : '—'}
                      </div>
                      <span className="text-[11px] text-brand-600 hover:underline">
                        Details →
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Card>

        {/* Right Column: Follow-ups Desk */}
        <Card className="p-0 flex flex-col overflow-hidden">
          <div className="p-4 border-b border-line/60 flex items-center justify-between">
            <div>
              <CardTitle className="text-base font-bold text-ink flex items-center gap-2">
                <Icon name="calendar" className="h-4 w-4 text-teal-600" />
                Follow-ups Desk
              </CardTitle>
              <CardDescription className="text-xs">
                Scheduled phone calls, customer proposals & client reminders
              </CardDescription>
            </div>
            <Link to="/sales/followups" className="text-xs font-semibold text-brand-600 hover:text-brand-700">
              Full Desk ({followUps.length})
            </Link>
          </div>

          <div className="flex-1 overflow-x-auto">
            {followUpsLoading ? (
              <div className="p-8 text-center text-sm text-ink-mute">Loading scheduled follow-ups...</div>
            ) : followUps.length === 0 ? (
              <div className="p-8 text-center text-sm text-ink-mute">
                <Icon name="checkCircle" className="mx-auto h-8 w-8 text-emerald-400 mb-2" />
                All caught up! No pending follow-ups right now.
              </div>
            ) : (
              <div className="divide-y divide-line/70">
                {followUps.slice(0, 6).map((fu) => {
                  const isOverdue = new Date(fu.dueAt) < now && fu.status === 'pending';
                  const leadInfo = fu.lead;
                  return (
                    <div key={fu._id} className="p-3.5 hover:bg-slate-50/80 transition-colors flex items-center justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <span className="font-semibold text-sm text-ink truncate">
                            {leadInfo?.name || 'Inquiry Contact'}
                          </span>
                          <Badge tone={fu.status === 'completed' ? 'ok' : isOverdue ? 'danger' : 'warn'}>
                            {fu.status === 'completed' ? 'Completed' : isOverdue ? 'Overdue' : 'Scheduled'}
                          </Badge>
                        </div>
                        <p className="mt-1 text-xs text-ink-mute line-clamp-1">
                          {fu.note || 'Scheduled inquiry follow-up'}
                        </p>
                        <div className="mt-1 flex items-center gap-2 text-[11px] text-ink-soft">
                          <span>⏰ {new Date(fu.dueAt).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })}</span>
                          {leadInfo?.phone && <span>· 📞 {leadInfo.phone}</span>}
                        </div>
                      </div>

                      <div className="shrink-0">
                        {fu.status === 'pending' ? (
                          <span className="text-xs font-medium text-amber-700 bg-amber-50 px-2 py-1 rounded border border-amber-200">
                            Call pending
                          </span>
                        ) : (
                          <span className="text-xs font-medium text-emerald-700 bg-emerald-50 px-2 py-1 rounded border border-emerald-200">
                            Done
                          </span>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </Card>
      </div>

      {/* Quick Access Tools for Sales Rep */}
      <div className="rounded-xl bg-gradient-to-r from-slate-900 to-slate-800 text-white p-6 shadow-lg">
        <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
          <div>
            <span className="text-xs font-semibold text-teal-400 uppercase tracking-wider">Representative Toolkit</span>
            <h3 className="text-lg font-bold text-white mt-1">
              Fast Fleet & Tariff Checkers
            </h3>
            <p className="text-xs text-slate-300 mt-1 max-w-xl">
              Quickly check vehicle availability, standard package tariffs, and live dispatch schedules to provide instant accurate quotes to your clients.
            </p>
          </div>
          <div className="flex flex-wrap gap-2.5">
            <Link
              to="/sales/availability"
              className="inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-semibold h-8 px-3 bg-slate-700 text-white hover:bg-slate-600 transition-colors"
            >
              <Icon name="search" className="mr-1 h-3.5 w-3.5" />
              Check Fleet Availability
            </Link>
            <Link
              to="/sales/packages"
              className="inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-semibold h-8 px-3 bg-slate-700 text-white hover:bg-slate-600 transition-colors"
            >
              <Icon name="tag" className="mr-1 h-3.5 w-3.5" />
              Tariff Packages
            </Link>
            <Link
              to="/sales/bookings"
              className="inline-flex items-center justify-center gap-1.5 rounded-md text-xs font-semibold h-8 px-3 bg-slate-700 text-white hover:bg-slate-600 transition-colors"
            >
              <Icon name="booking" className="mr-1 h-3.5 w-3.5" />
              My Bookings ({bookings.length})
            </Link>
          </div>
        </div>
      </div>

      {/* Lead Details Read-Only Modal */}
      {selectedLead && (
        <Modal
          open={!!selectedLead}
          onClose={() => setSelectedLead(null)}
          title={`Lead In-Depth Overview: ${selectedLead.name}`}
        >
          <div className="space-y-4">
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
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Contact Phone</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.phone}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Email Address</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.email || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Trip Preference</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.tripType || 'Local / Rental'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Vehicle Category</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.vehicleCategory || 'Sedan / SUV'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Pickup Location</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.pickup || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Drop Destination</span>
                <span className="font-bold text-ink mt-0.5 block">{selectedLead.drop || '—'}</span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
                <span className="text-ink-mute block font-medium">Travel Date & Time</span>
                <span className="font-bold text-ink mt-0.5 block">
                  {selectedLead.travelDate ? `${selectedLead.travelDate} ${selectedLead.pickupTime || ''}` : 'Flexible'}
                </span>
              </div>
              <div className="p-2.5 rounded bg-slate-50 border border-line/60">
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
export default SalesDashboardPage;
