import { useState, useMemo, useEffect, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { leadsApi } from '@/features/leads/api/leads.api';
import { salesExecutiveOptionsApi } from '@/features/leads/api/lookup.api';
import { useBatchAssignLeads, useAssignLead } from '@/features/leads/hooks/useLeads';
import { useCan } from '@/app/permissions';
import { useBranchStore } from '@/app/branch-store';
import { Card } from '@/shared/components/ui/Card';
import { Badge, StatusBadge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';
import { Select } from '@/shared/components/ui/Select';
import { Modal } from '@/shared/components/ui/Modal';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { AccessDenied } from '@/shared/components/feedback/AccessDenied';
import { Lead } from '@/features/leads/types';

const STATUS_TABS = [
  { id: 'ALL', label: 'All Leads', icon: 'leads' },
  { id: 'UNASSIGNED', label: 'Unassigned', icon: 'bell' },
  { id: 'New', label: 'New', icon: 'dot' },
  { id: 'Contacted', label: 'Contacted', icon: 'dot' },
  { id: 'Qualified', label: 'Qualified', icon: 'dot' },
  { id: 'Quote Sent', label: 'Quote Sent', icon: 'dot' },
  { id: 'Negotiation', label: 'Negotiation', icon: 'dot' },
  { id: 'Confirmed', label: 'Confirmed', icon: 'dot' },
  { id: 'Lost', label: 'Lost', icon: 'dot' },
  { id: 'Cancelled', label: 'Cancelled', icon: 'dot' },
] as const;

const PAGE_SIZE = 150;
const INITIAL_SCROLL_CHUNK = 20;
const SCROLL_STEP = 20;

export function AssignLeadsPage() {
  const can = useCan();
  const { activeBranchId, activeBranchName } = useBranchStore();
  const [activeTab, setActiveTab] = useState<string>('ALL');
  const [search, setSearch] = useState('');
  const [currentPage, setCurrentPage] = useState(1);
  const [visibleCount, setVisibleCount] = useState(INITIAL_SCROLL_CHUNK);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [targetExecId, setTargetExecId] = useState('');
  const [autoDistributeModalOpen, setAutoDistributeModalOpen] = useState(false);
  const [autoDistributeMode, setAutoDistributeMode] = useState<'round-robin' | 'random'>('round-robin');

  const bottomObserverRef = useRef<HTMLDivElement | null>(null);

  const { mutate: batchAssign, isPending: isBatchAssigning } = useBatchAssignLeads();
  const { mutate: singleAssign } = useAssignLead();

  // 1. Fetch Sales Executives
  const { data: salesExecutives = [], isLoading: isLoadingExecutives } = useQuery({
    queryKey: ['lookup', 'sales-executives'],
    queryFn: salesExecutiveOptionsApi.list,
    enabled: can('leads.assign'),
  });

  // 2. Fetch Leads with 150 records per page
  const { data: leadsResponse, isLoading: isLoadingLeads, isFetching, refetch } = useQuery({
    queryKey: ['leads', 'assign-page', activeTab, activeBranchId, currentPage, search],
    queryFn: () =>
      leadsApi.list(
        {
          page: currentPage,
          status: activeTab === 'ALL' || activeTab === 'UNASSIGNED' ? undefined : activeTab,
          unassigned: activeTab === 'UNASSIGNED' ? true : undefined,
          branchId: activeBranchId === 'all' ? undefined : activeBranchId,
          search: search.trim() || undefined,
        },
        PAGE_SIZE,
      ),
    enabled: can('leads.assign'),
  });

  const pageLeads = useMemo(() => {
    if (!leadsResponse) return [];
    if (Array.isArray((leadsResponse as any).data)) return (leadsResponse as any).data as Lead[];
    if (Array.isArray(leadsResponse)) return leadsResponse as Lead[];
    return [];
  }, [leadsResponse]);
  const totalCount = leadsResponse?.meta?.total ?? pageLeads.length;
  const totalPages = Math.max(1, Math.ceil(totalCount / PAGE_SIZE));

  // Reset visible scroll window when tab, page, or search changes
  useEffect(() => {
    setVisibleCount(INITIAL_SCROLL_CHUNK);
  }, [activeTab, currentPage, search]);

  // Infinite scroll progressive reveal within the current 150 page
  useEffect(() => {
    const target = bottomObserverRef.current;
    if (!target) return;

    const observer = new IntersectionObserver(
      (entries) => {
        if (entries[0].isIntersecting) {
          setVisibleCount((prev) => {
            if (prev < pageLeads.length) {
              return Math.min(prev + SCROLL_STEP, pageLeads.length);
            }
            return prev;
          });
        }
      },
      { rootMargin: '120px' },
    );

    observer.observe(target);
    return () => observer.disconnect();
  }, [pageLeads.length]);

  const visibleLeads = useMemo(() => {
    return pageLeads.slice(0, visibleCount);
  }, [pageLeads, visibleCount]);

  // Checkbox selection helpers
  const allVisibleSelected = visibleLeads.length > 0 && visibleLeads.every((l) => selectedIds.has(l._id));
  const someVisibleSelected = visibleLeads.some((l) => selectedIds.has(l._id));

  const toggleSelectAllVisible = () => {
    const next = new Set(selectedIds);
    if (allVisibleSelected) {
      visibleLeads.forEach((l) => next.delete(l._id));
    } else {
      visibleLeads.forEach((l) => next.add(l._id));
    }
    setSelectedIds(next);
  };

  const selectAllOnPage = () => {
    const next = new Set(selectedIds);
    pageLeads.forEach((l) => next.add(l._id));
    setSelectedIds(next);
  };

  const selectAllUnassignedOnPage = () => {
    const next = new Set(selectedIds);
    pageLeads
      .filter((l) => !l.assignedUserId)
      .forEach((l) => next.add(l._id));
    setSelectedIds(next);
  };

  const clearSelection = () => setSelectedIds(new Set());

  const toggleLead = (id: string) => {
    const next = new Set(selectedIds);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setSelectedIds(next);
  };

  // Execution Handlers
  const handleAssignSelectedToExec = () => {
    if (!targetExecId || selectedIds.size === 0) return;
    batchAssign(
      {
        leadIds: Array.from(selectedIds),
        assignedUserId: targetExecId,
        mode: 'specific',
      },
      {
        onSuccess: () => {
          clearSelection();
          void refetch();
        },
      },
    );
  };

  const handleDistributeSelected = (mode: 'round-robin' | 'random') => {
    if (selectedIds.size === 0) return;
    batchAssign(
      {
        leadIds: Array.from(selectedIds),
        mode,
      },
      {
        onSuccess: () => {
          clearSelection();
          void refetch();
        },
      },
    );
  };

  const handleAutoDistributeUnassigned = () => {
    batchAssign(
      {
        unassignedOnly: true,
        mode: autoDistributeMode,
        status: activeTab === 'ALL' || activeTab === 'UNASSIGNED' ? undefined : activeTab,
      },
      {
        onSuccess: () => {
          setAutoDistributeModalOpen(false);
          clearSelection();
          void refetch();
        },
      },
    );
  };

  if (!can('leads.assign')) return <AccessDenied permission="leads.assign" />;

  const selectedCount = selectedIds.size;
  const execOptions = salesExecutives.map((se) => ({
    value: se._id,
    label: `${se.name}${se.email ? ` (${se.email})` : ''}`,
  }));

  return (
    <div className="space-y-5 pb-16">
      {/* Top Header */}
      <PageHeader
        title="Assign & Distribute Leads"
        description="Comprehensive bulk delegation console — assign leads individually, by batch, or auto-distribute across active Sales Executives."
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setAutoDistributeModalOpen(true)}
              className="border-brand-300 text-brand-700 hover:bg-brand-50 font-semibold"
            >
              <Icon name="refresh" className="mr-1.5 h-3.5 w-3.5" />
              ⚡ Auto-Distribute Unassigned Leads
            </Button>
            <Button variant="secondary" size="sm" onClick={() => refetch()}>
              <Icon name="refresh" className="mr-1.5 h-3.5 w-3.5" />
              Refresh
            </Button>
          </div>
        }
      />

      {/* Tabs by Status */}
      <div className="border-b border-line overflow-x-auto custom-scrollbar pb-px">
        <nav className="flex space-x-2">
          {STATUS_TABS.map((tab) => {
            const isActive = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  setCurrentPage(1);
                  clearSelection();
                }}
                className={`flex items-center gap-2 py-2.5 px-3.5 rounded-t-lg text-xs font-semibold whitespace-nowrap transition-colors border-b-2 ${
                  isActive
                    ? 'border-brand-600 text-brand-700 bg-white shadow-xs font-bold'
                    : 'border-transparent text-ink-mute hover:text-ink hover:bg-slate-100/60'
                }`}
              >
                {tab.id === 'UNASSIGNED' ? (
                  <span className="inline-block h-2 w-2 rounded-full bg-amber-500 animate-pulse" />
                ) : null}
                <span>{tab.label}</span>
                {isActive && (
                  <span className="ml-1 rounded-full bg-brand-100 text-brand-800 px-2 py-0.5 text-[11px] font-extrabold">
                    {totalCount}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Search & Bulk Selection Toolbar */}
      <Card className="p-4 shadow-xs">
        <div className="flex flex-col md:flex-row gap-3 items-center justify-between">
          <div className="relative w-full md:w-80">
            <Icon name="search" className="absolute left-3 top-2.5 h-4 w-4 text-ink-mute" />
            <input
              type="text"
              placeholder="Search by customer, phone, route, lead number..."
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setCurrentPage(1);
              }}
              className="w-full pl-9 pr-3 py-2 text-xs rounded-lg border border-line bg-surface text-ink placeholder:text-ink-mute focus:outline-none focus:ring-2 focus:ring-brand-500"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end text-xs">
            <Button variant="ghost" size="sm" onClick={toggleSelectAllVisible}>
              {allVisibleSelected ? 'Deselect Visible' : `Select Visible (${visibleLeads.length})`}
            </Button>
            <Button variant="ghost" size="sm" onClick={selectAllOnPage}>
              Select All On Page ({pageLeads.length})
            </Button>
            <Button variant="ghost" size="sm" onClick={selectAllUnassignedOnPage}>
              Select Unassigned On Page
            </Button>
            {selectedCount > 0 && (
              <Button variant="ghost" size="sm" onClick={clearSelection} className="text-rose-600 hover:text-rose-700">
                Clear ({selectedCount})
              </Button>
            )}
          </div>
        </div>
      </Card>

      {/* Sticky / Active Action Bar when leads are selected */}
      {selectedCount > 0 && (
        <div className="sticky top-4 z-20 rounded-xl bg-slate-900 text-white p-4 shadow-xl border border-slate-700 flex flex-col md:flex-row items-center justify-between gap-4 animate-in fade-in slide-in-from-top-2 duration-200">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-500 text-white font-black text-sm">
              {selectedCount}
            </div>
            <div>
              <div className="font-bold text-sm">
                {selectedCount} {selectedCount === 1 ? 'Lead' : 'Leads'} Selected
              </div>
              <p className="text-[11px] text-slate-300">
                Select a Sales Executive to delegate directly, or choose auto-distribution.
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 w-full md:w-auto justify-end">
            <div className="w-56 text-ink">
              <Select
                id="target-exec"
                placeholder={isLoadingExecutives ? 'Loading executives...' : 'Select Sales Executive'}
                value={targetExecId}
                options={execOptions}
                onChange={(v) => setTargetExecId(v)}
              />
            </div>
            <Button
              variant="primary"
              size="sm"
              disabled={isBatchAssigning || !targetExecId}
              onClick={handleAssignSelectedToExec}
              className="bg-brand-500 hover:bg-brand-600 text-white font-semibold"
            >
              {isBatchAssigning ? 'Assigning...' : 'Assign to Executive'}
            </Button>

            <Button
              variant="secondary"
              size="sm"
              disabled={isBatchAssigning}
              onClick={() => handleDistributeSelected('round-robin')}
              className="bg-slate-800 text-white border-slate-600 hover:bg-slate-700 font-medium"
              title="Evenly divides the selected leads across all active sales executives"
            >
              Distribute (Round-Robin)
            </Button>

            <Button
              variant="secondary"
              size="sm"
              disabled={isBatchAssigning}
              onClick={() => handleDistributeSelected('random')}
              className="bg-slate-800 text-white border-slate-600 hover:bg-slate-700 font-medium"
              title="Randomly distributes selected leads among available sales executives"
            >
              Random
            </Button>
          </div>
        </div>
      )}

      {/* Leads Table Container */}
      <Card className="p-0 overflow-hidden shadow-xs border border-line">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs text-ink">
            <thead className="bg-slate-50 border-b border-line text-[11px] font-semibold text-ink-mute uppercase tracking-wider">
              <tr>
                <th className="w-10 px-4 py-3 text-center">
                  <input
                    type="checkbox"
                    checked={allVisibleSelected}
                    ref={(el) => {
                      if (el) el.indeterminate = !allVisibleSelected && someVisibleSelected;
                    }}
                    onChange={toggleSelectAllVisible}
                    className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-500 cursor-pointer"
                  />
                </th>
                <th className="px-4 py-3">Lead / Customer</th>
                <th className="px-4 py-3">Trip Specifications</th>
                <th className="px-4 py-3">Vehicle / Class</th>
                <th className="px-4 py-3">Value</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Currently Assigned</th>
                <th className="px-4 py-3 text-right">Quick Assign</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line/70">
              {isLoadingLeads ? (
                <tr>
                  <td colSpan={8} className="px-4 py-16 text-center text-ink-mute">
                    <div className="flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-brand-600 border-t-transparent" />
                      <span>Loading leads for assignment...</span>
                    </div>
                  </td>
                </tr>
              ) : visibleLeads.length === 0 ? (
                <tr>
                  <td colSpan={8} className="px-4 py-16 text-center text-ink-mute">
                    <Icon name="leads" className="mx-auto h-8 w-8 text-slate-300 mb-2" />
                    No leads found matching current filter or search criteria.
                  </td>
                </tr>
              ) : (
                visibleLeads.map((lead: Lead) => {
                  const isSelected = selectedIds.has(lead._id);
                  const isAssigned = Boolean(lead.assignedUserId);
                  const assigneeName = lead.assignedUser?.name;

                  return (
                    <tr
                      key={lead._id}
                      className={`hover:bg-slate-50/80 transition-colors ${
                        isSelected ? 'bg-brand-50/50' : isAssigned ? '' : 'bg-amber-50/20'
                      }`}
                    >
                      <td className="w-10 px-4 py-3 text-center" onClick={(e) => e.stopPropagation()}>
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => toggleLead(lead._id)}
                          className="h-4 w-4 rounded border-line text-brand-600 focus:ring-brand-500 cursor-pointer"
                        />
                      </td>

                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <Link
                            to={`/admin/leads/${lead._id}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="font-mono text-xs font-bold text-brand-700 hover:underline flex items-center gap-1"
                          >
                            {lead.leadNumber}
                            <span className="text-[10px] text-ink-mute">↗</span>
                          </Link>
                          <Badge tone={lead.priority === 'High' || lead.priority === 'Urgent' ? 'danger' : 'neutral'}>
                            {lead.priority || 'Normal'}
                          </Badge>
                        </div>
                        <div className="font-semibold text-ink text-xs mt-0.5">{lead.name}</div>
                        <div className="text-ink-mute text-[11px] mt-0.5 flex items-center gap-2">
                          <span>📞 {lead.phone}</span>
                          {lead.email && <span>· ✉️ {lead.email}</span>}
                        </div>
                      </td>

                      <td className="px-4 py-3">
                        <div className="font-medium text-ink">
                          {[lead.pickup, lead.drop].filter(Boolean).join(' → ') || 'Local / Rental'}
                        </div>
                        {lead.travelDate && (
                          <div className="text-[11px] text-brand-700 mt-0.5 font-medium">
                            📅 {new Date(lead.travelDate).toLocaleDateString()}{lead.pickupTime ? ` · ${lead.pickupTime}` : ''}
                          </div>
                        )}
                        {lead.passengers ? (
                          <div className="text-[11px] text-ink-mute mt-0.5">👥 {lead.passengers} Passengers</div>
                        ) : null}
                      </td>

                      <td className="px-4 py-3">
                        <span className="font-medium text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px]">
                          {lead.vehicleCategory || 'Any Vehicle'}
                        </span>
                        {lead.tripType && (
                          <div className="text-[11px] text-ink-mute mt-0.5">{lead.tripType}</div>
                        )}
                      </td>

                      <td className="px-4 py-3 font-bold text-emerald-700 text-xs">
                        ₹{lead.estimatedValue ? Number(lead.estimatedValue).toLocaleString() : '0'}
                      </td>

                      <td className="px-4 py-3">
                        <StatusBadge status={lead.status} />
                      </td>

                      <td className="px-4 py-3">
                        {isAssigned ? (
                          <div className="flex items-center gap-1.5">
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-semibold bg-emerald-50 text-emerald-800 border border-emerald-200">
                              ✓ {assigneeName || 'Sales Executive'}
                            </span>
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-md text-[11px] font-bold bg-amber-50 text-amber-900 border border-amber-300 animate-pulse">
                            ⚠️ Unassigned
                          </span>
                        )}
                      </td>

                      <td className="px-4 py-3 text-right" onClick={(e) => e.stopPropagation()}>
                        <div className="inline-block w-40 text-left">
                          <Select
                            id={`row-assign-${lead._id}`}
                            placeholder="Assign to..."
                            value={lead.assignedUserId ?? ''}
                            options={execOptions}
                            onChange={(userId) => {
                              if (userId && userId !== lead.assignedUserId) {
                                singleAssign(
                                  { id: lead._id, userId },
                                  {
                                    onSuccess: () => void refetch(),
                                  },
                                );
                              }
                            }}
                          />
                        </div>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Scroll Sentinel for Progressive 20-row Loading */}
        <div ref={bottomObserverRef} className="h-6 w-full" />

        {/* Progressive Scrolling Indicator */}
        {visibleCount < pageLeads.length && (
          <div className="p-4 border-t border-line bg-slate-50 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-ink-mute">
            <span>
              Showing <strong className="text-ink">{visibleCount}</strong> of <strong className="text-ink">{pageLeads.length}</strong> loaded leads on this page. Scroll down to view next 20.
            </span>
            <Button
              variant="secondary"
              size="sm"
              onClick={() => setVisibleCount((prev) => Math.min(prev + SCROLL_STEP, pageLeads.length))}
            >
              Load More (+20)
            </Button>
          </div>
        )}

        {/* Page End & Pagination Bar (After up to 150 records per page) */}
        <div className="p-4 border-t border-line bg-white flex flex-col sm:flex-row items-center justify-between gap-3 text-xs">
          <div className="text-ink-mute">
            Page <strong className="text-ink">{currentPage}</strong> of <strong className="text-ink">{totalPages}</strong> · Total <strong className="text-ink">{totalCount}</strong> leads in queue
            {isFetching && <span className="ml-2 text-brand-600 font-semibold">(Updating...)</span>}
          </div>

          <div className="flex items-center gap-2">
            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage <= 1 || isFetching}
              onClick={() => {
                setCurrentPage((p) => Math.max(1, p - 1));
                clearSelection();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              ← Previous 150
            </Button>

            <span className="px-2 font-bold text-ink">
              {currentPage} / {totalPages}
            </span>

            <Button
              variant="secondary"
              size="sm"
              disabled={currentPage >= totalPages || isFetching}
              onClick={() => {
                setCurrentPage((p) => Math.min(totalPages, p + 1));
                clearSelection();
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            >
              Next 150 →
            </Button>
          </div>
        </div>
      </Card>

      {/* Auto-Distribute Unassigned Leads Modal */}
      <Modal
        open={autoDistributeModalOpen}
        onClose={() => setAutoDistributeModalOpen(false)}
        title="Auto-Distribute Unassigned Leads"
      >
        <div className="space-y-4">
          <p className="text-sm text-ink-soft">
            Automatically find and allocate unassigned inquiries across active Sales Executives. No manual selection required.
          </p>

          <div className="rounded-lg bg-amber-50 p-3 border border-amber-200 text-xs text-amber-900 space-y-1">
            <div className="font-bold flex items-center gap-1.5">
              <span>⚡ Active Sales Executives: {salesExecutives.length}</span>
            </div>
            <div>
              {salesExecutives.map((se) => se.name).join(', ') || 'No active sales executives available.'}
            </div>
          </div>

          <div>
            <label className="field-label">Distribution Strategy</label>
            <div className="grid grid-cols-2 gap-3 mt-1.5">
              <button
                type="button"
                onClick={() => setAutoDistributeMode('round-robin')}
                className={`p-3 rounded-lg border text-left text-xs transition-all ${
                  autoDistributeMode === 'round-robin'
                    ? 'border-brand-600 bg-brand-50/60 font-semibold text-brand-900'
                    : 'border-line hover:bg-slate-50 text-ink'
                }`}
              >
                <div className="font-bold">⚖️ Round-Robin</div>
                <div className="text-[11px] text-ink-mute mt-1">
                  Distributes leads equally and evenly in sequence across all executives.
                </div>
              </button>

              <button
                type="button"
                onClick={() => setAutoDistributeMode('random')}
                className={`p-3 rounded-lg border text-left text-xs transition-all ${
                  autoDistributeMode === 'random'
                    ? 'border-brand-600 bg-brand-50/60 font-semibold text-brand-900'
                    : 'border-line hover:bg-slate-50 text-ink'
                }`}
              >
                <div className="font-bold">🎲 Random</div>
                <div className="text-[11px] text-ink-mute mt-1">
                  Assigns unassigned leads randomly among available executives.
                </div>
              </button>
            </div>
          </div>

          <div className="pt-3 flex items-center justify-end gap-2 border-t border-line">
            <Button variant="secondary" size="sm" onClick={() => setAutoDistributeModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              size="sm"
              disabled={isBatchAssigning || salesExecutives.length === 0}
              onClick={handleAutoDistributeUnassigned}
            >
              {isBatchAssigning ? 'Distributing...' : 'Start Auto-Distribution'}
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
