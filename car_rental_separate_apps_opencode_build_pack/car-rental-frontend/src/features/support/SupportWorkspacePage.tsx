import React, { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';

const STATUS_OPTIONS = ['open', 'assigned', 'in_progress', 'waiting_on_tenant', 'resolved', 'closed'];
const PRIORITY_OPTIONS = ['LOW', 'MEDIUM', 'HIGH', 'URGENT'];

function formatDate(value?: string | Date | null) {
  return value ? new Date(value).toLocaleString() : '—';
}

function slaTone(hoursLeft: number | null, breached: boolean) {
  if (breached || hoursLeft === 0) return 'bg-rose-50 text-rose-700 border-rose-200';
  if (hoursLeft !== null && hoursLeft <= 2) return 'bg-amber-50 text-amber-700 border-amber-200';
  return 'bg-emerald-50 text-emerald-700 border-emerald-200';
}

export const SupportWorkspacePage: React.FC = () => {
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [selectedId, setSelectedId] = useState('');
  const [detail, setDetail] = useState<any>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [reply, setReply] = useState('');
  const [posting, setPosting] = useState(false);
  const [statusDraft, setStatusDraft] = useState('');
  const [priorityDraft, setPriorityDraft] = useState('');
  const [kbQuery, setKbQuery] = useState('');
  const [kbResults, setKbResults] = useState<any[]>([]);
  const [kbLoading, setKbLoading] = useState(false);
  const [csat, setCsat] = useState<any>(null);
  const [csatLoading, setCsatLoading] = useState(true);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      setError('');
      const [queue, csatResult] = await Promise.all([
        api.get('/superadmin/support-workspace'),
        api.get('/superadmin/support-csat'),
      ]);
      setTickets(Array.isArray(queue.data) ? queue.data : []);
      setCsat(csatResult.data || null);
    } catch {
      setTickets([]);
      setError('Could not load the assigned support queue.');
    } finally {
      setLoading(false);
      setCsatLoading(false);
    }
  };

  useEffect(() => {
    void fetchQueue();
  }, []);

  const selectedTicket = useMemo(
    () => tickets.find((ticket) => String(ticket._id || ticket.ticketId) === selectedId),
    [tickets, selectedId],
  );

  const openTicket = async (ticket: any) => {
    const id = String(ticket._id || ticket.ticketId || '');
    if (!id) return;
    setSelectedId(id);
    setDetailLoading(true);
    setError('');
    try {
      const res = await api.get(`/superadmin/support-tickets/${encodeURIComponent(id)}/360`);
      setDetail(res.data || null);
      setStatusDraft(res.data?.ticket?.status || '');
      setPriorityDraft(res.data?.ticket?.priority || '');
      setReply('');
      setKbResults(res.data?.kbSuggestions || []);
      setKbQuery(res.data?.ticket?.subject || '');
    } catch (err: any) {
      setDetail(null);
      setError(err?.message || 'Could not load ticket 360.');
    } finally {
      setDetailLoading(false);
    }
  };

  const refreshDetail = async () => {
    if (selectedId) {
      await openTicket({ _id: selectedId, ticketId: selectedId });
      await fetchQueue();
    }
  };

  const updateStatus = async () => {
    if (!selectedId || !statusDraft) return;
    setPosting(true);
    try {
      await api(`/superadmin/support-tickets/${encodeURIComponent(selectedId)}`, {
        method: 'PATCH',
        body: { status: statusDraft, priority: priorityDraft || undefined },
      });
      await refreshDetail();
    } catch (err: any) {
      setError(err?.message || 'Could not update ticket.');
    } finally {
      setPosting(false);
    }
  };

  const postReply = async () => {
    if (!selectedId || !reply.trim()) return;
    setPosting(true);
    setError('');
    try {
      await api(`/superadmin/support-tickets/${encodeURIComponent(selectedId)}/comments`, {
        method: 'POST',
        body: { text: reply.trim() },
      });
      setReply('');
      await refreshDetail();
    } catch (err: any) {
      setError(err?.message || 'Could not post reply.');
    } finally {
      setPosting(false);
    }
  };

  const escalate = async () => {
    if (!selectedId) return;
    const reason = window.prompt('Escalation reason', 'Customer impact requires senior support');
    if (!reason) return;
    setPosting(true);
    try {
      await api(`/superadmin/support-tickets/${encodeURIComponent(selectedId)}/escalate`, {
        method: 'POST',
        body: { reason },
      });
      await refreshDetail();
    } catch (err: any) {
      setError(err?.message || 'Could not escalate ticket.');
    } finally {
      setPosting(false);
    }
  };

  const redactTicket = async () => {
    if (!selectedId) return;
    const reason = window.prompt('Redaction reason', 'Remove customer PII from ticket text');
    if (!reason) return;
    if (!window.confirm('Redact emails, phone numbers, PAN and Aadhaar patterns in this ticket? This is audit-logged.')) return;
    setPosting(true);
    try {
      await api(`/superadmin/support-tickets/${encodeURIComponent(selectedId)}/redact`, {
        method: 'POST',
        body: { reason },
      });
      await refreshDetail();
    } catch (err: any) {
      setError(err?.message || 'Could not redact ticket PII.');
    } finally {
      setPosting(false);
    }
  };

  const searchKnowledge = async () => {
    setKbLoading(true);
    try {
      const res = await api.get(`/superadmin/knowledge-base/search?q=${encodeURIComponent(kbQuery)}`);
      setKbResults(Array.isArray(res.data) ? res.data : []);
    } catch (err: any) {
      setError(err?.message || 'Knowledge search failed.');
    } finally {
      setKbLoading(false);
    }
  };

  const insertArticle = (article: any) => {
    setReply((previous) => `${previous ? `${previous}\n\n` : ''}${article.title}\n\n${article.body}`.slice(0, 4000));
  };

  const openTenantSession = async () => {
    const tenantId = String(detail?.tenant?.companyId || selectedTicket?.companyId || selectedTicket?.tenantId || '');
    if (!tenantId) return;
    setError('');
    const reason = window.prompt('Reason for opening this tenant session (required)', 'Ticket investigation');
    if (!reason || reason.trim().length < 5) {
      setError('An explicit impersonation reason is required.');
      return;
    }
    const minutes = Number(window.prompt('Session length in minutes (5–60)', '10') || 10);
    try {
      const response: any = await api(`/superadmin/tenants/${encodeURIComponent(tenantId)}/impersonate`, {
        method: 'POST',
        body: { reason: reason.trim(), minutes },
      });
      const payload = response.data || response;
      if (!payload?.accessToken || !payload?.user) throw new Error('Support session was not created');
      useAuthStore.getState().setSession({ accessToken: payload.accessToken }, payload.user, ['*']);
      window.location.href = '/admin/dashboard';
    } catch (err: any) {
      setError(err?.message || 'Unable to open the assigned tenant session.');
    }
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-slate-900">Support Engineer Workbench</h1>
          <p className="text-sm text-slate-500 mt-1">
            Assigned tenants only. Ticket 360, SLA, escalation, knowledge insertion, CSAT and PII-safe diagnostics.
          </p>
        </div>
        <button onClick={() => void fetchQueue()} className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100">
          Refresh queue
        </button>
      </div>

      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs font-semibold text-red-700">
          {error}
        </div>
      )}

      <div className="grid gap-6 xl:grid-cols-[minmax(0,1.15fr)_minmax(0,1fr)]">
        <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
          <div className="p-4 border-b border-slate-100 flex items-center justify-between">
            <div className="font-semibold text-slate-900 text-sm">Assigned Support Queue</div>
            <span className="text-xs text-slate-500">{tickets.length} ticket(s)</span>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm text-slate-600">
              <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
                <tr>
                  <th className="p-3.5">Ticket #</th>
                  <th className="p-3.5">Tenant</th>
                  <th className="p-3.5">Subject</th>
                  <th className="p-3.5">SLA</th>
                  <th className="p-3.5">Status</th>
                  <th className="p-3.5 text-right">360</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr><td colSpan={6} className="p-8 text-center text-slate-400">Loading support queue...</td></tr>
                ) : tickets.length === 0 ? (
                  <tr><td colSpan={6} className="p-8 text-center text-slate-400">No tenants are assigned to this support account.</td></tr>
                ) : tickets.map((ticket) => {
                  const id = String(ticket._id || ticket.ticketId);
                  const breached = ticket.isFirstResponseBreached || ticket.isResolutionBreached;
                  return (
                    <tr key={id} className={`hover:bg-slate-50 transition-colors ${selectedId === id ? 'bg-blue-50/60' : ''}`}>
                      <td className="p-3.5 font-mono font-bold text-slate-900">{ticket.ticketId}</td>
                      <td className="p-3.5 font-medium text-slate-900">{ticket.tenantName}</td>
                      <td className="p-3.5 text-slate-800">
                        <div>{ticket.subject}</div>
                        <div className="text-[11px] text-slate-500">{ticket.category} · {ticket.priority}</div>
                      </td>
                      <td className="p-3.5">
                        <span className={`text-[11px] font-semibold px-2 py-1 rounded border ${breached ? 'bg-rose-50 text-rose-700 border-rose-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}`}>
                          {breached ? 'Breached' : `${ticket.firstResponseHoursLeft ?? 0}h / ${ticket.resolutionHoursLeft ?? 0}h`}
                        </span>
                      </td>
                      <td className="p-3.5">
                        <span className="text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize bg-slate-100 text-slate-700 border border-slate-200">
                          {String(ticket.status).replace(/_/g, ' ')}
                        </span>
                      </td>
                      <td className="p-3.5 text-right">
                        <button
                          onClick={() => void openTicket(ticket)}
                          className="rounded-lg border border-blue-200 bg-blue-50 px-3 py-1.5 text-xs font-semibold text-blue-800 hover:bg-blue-100"
                        >
                          Open 360
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-4">
          {detailLoading ? (
            <div className="p-8 text-center text-xs text-slate-400">Loading ticket 360...</div>
          ) : !detail ? (
            <div className="p-8 text-center text-xs text-slate-400">Select a ticket to open the 360 view.</div>
          ) : (
            <>
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <div className="font-mono text-sm font-bold text-slate-900">{detail.ticket.ticketId}</div>
                  <h2 className="text-base font-bold text-slate-900 mt-1">{detail.ticket.subject}</h2>
                  <p className="text-xs text-slate-500">{detail.tenant.name} · {detail.tenant.planName} · {detail.tenant.status}</p>
                  {detail.ticket.redactedAt && (
                    <p className="mt-1 text-[11px] font-semibold text-violet-700">
                      PII redacted {formatDate(detail.ticket.redactedAt)} by {detail.ticket.redactedBy || 'support'}
                    </p>
                  )}
                </div>
                <button onClick={() => void openTenantSession()} className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100">
                  Open tenant session
                </button>
              </div>

              <div className="grid grid-cols-2 gap-2 text-xs">
                <div className={`rounded-lg border p-2 ${slaTone(detail.sla.firstResponseHoursLeft, detail.sla.firstResponseBreached)}`}>
                  <div className="font-bold">First response</div>
                  <div>{detail.sla.firstResponseBreached ? 'Breached' : `${detail.sla.firstResponseHoursLeft ?? 0}h left`}</div>
                  <div className="opacity-80">{formatDate(detail.sla.firstResponseDueAt)}</div>
                </div>
                <div className={`rounded-lg border p-2 ${slaTone(detail.sla.resolutionHoursLeft, detail.sla.resolutionBreached)}`}>
                  <div className="font-bold">Resolution</div>
                  <div>{detail.sla.resolutionBreached ? 'Breached' : `${detail.sla.resolutionHoursLeft ?? 0}h left`}</div>
                  <div className="opacity-80">{formatDate(detail.sla.resolutionDueAt)}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2">
                  <div className="font-bold text-slate-800">Escalation</div>
                  <div>{detail.escalation.label}</div>
                  <div className="text-slate-500">Next: {detail.escalation.nextLabel}</div>
                </div>
                <div className="rounded-lg border border-slate-200 p-2">
                  <div className="font-bold text-slate-800">PII safe</div>
                  <div>{detail.tenant.adminEmail || '—'}</div>
                  <div className="text-slate-500">{detail.tenant.adminPhone || 'phone masked'}</div>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="text-xs font-bold text-slate-800">Update ticket</div>
                <div className="grid grid-cols-2 gap-2">
                  <select value={statusDraft} onChange={(e) => setStatusDraft(e.target.value)} className="rounded border border-slate-300 p-2 text-xs">
                    {STATUS_OPTIONS.map((status) => <option key={status} value={status}>{status.replace(/_/g, ' ')}</option>)}
                  </select>
                  <select value={priorityDraft} onChange={(e) => setPriorityDraft(e.target.value)} className="rounded border border-slate-300 p-2 text-xs">
                    {PRIORITY_OPTIONS.map((priority) => <option key={priority} value={priority}>{priority}</option>)}
                  </select>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button disabled={posting} onClick={() => void updateStatus()} className="rounded bg-slate-900 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">Save status</button>
                  <button disabled={posting} onClick={() => void escalate()} className="rounded border border-rose-200 bg-rose-50 px-3 py-1.5 text-xs font-bold text-rose-700 disabled:opacity-50">Escalate</button>
                  <button disabled={posting} onClick={() => void redactTicket()} className="rounded border border-violet-200 bg-violet-50 px-3 py-1.5 text-xs font-bold text-violet-700 disabled:opacity-50">Redact PII</button>
                  <button disabled={posting} onClick={() => void refreshDetail()} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">Refresh 360</button>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="text-xs font-bold text-slate-800">Reply thread</div>
                <div className="max-h-48 space-y-2 overflow-y-auto">
                  {(detail.ticket.comments || []).map((comment: any, index: number) => (
                    <div key={index} className="rounded bg-slate-50 border border-slate-200 p-2 text-xs">
                      <div className="flex justify-between gap-2 text-[11px] text-slate-500">
                        <span className="font-semibold text-slate-700">{comment.senderName} · {comment.senderRole}</span>
                        <span>{formatDate(comment.createdAt)}</span>
                      </div>
                      <div className="mt-1 whitespace-pre-wrap text-slate-700">{comment.text}</div>
                    </div>
                  ))}
                  {(detail.ticket.comments || []).length === 0 && <div className="text-xs text-slate-400">No comments yet.</div>}
                </div>
                <textarea
                  value={reply}
                  onChange={(e) => setReply(e.target.value)}
                  rows={4}
                  placeholder="Write a tenant reply or insert a knowledge article..."
                  className="w-full rounded border border-slate-300 p-2 text-xs"
                />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[11px] text-slate-400">{reply.length}/4000 · support replies mark first response</span>
                  <button disabled={posting || !reply.trim()} onClick={() => void postReply()} className="rounded bg-blue-600 px-3 py-1.5 text-xs font-bold text-white disabled:opacity-50">
                    {posting ? 'Sending...' : 'Send reply'}
                  </button>
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <div className="text-xs font-bold text-slate-800">Knowledge base</div>
                  <span className="text-[11px] text-slate-400">Insert into reply</span>
                </div>
                <div className="flex gap-2">
                  <input
                    value={kbQuery}
                    onChange={(e) => setKbQuery(e.target.value)}
                    onKeyDown={(e) => { if (e.key === 'Enter') void searchKnowledge(); }}
                    placeholder="Search title, body, tags or category"
                    className="min-w-0 flex-1 rounded border border-slate-300 p-2 text-xs"
                  />
                  <button disabled={kbLoading} onClick={() => void searchKnowledge()} className="rounded border border-slate-300 px-3 py-1.5 text-xs font-bold text-slate-700 disabled:opacity-50">
                    {kbLoading ? 'Searching...' : 'Search'}
                  </button>
                </div>
                <div className="max-h-44 space-y-2 overflow-y-auto">
                  {kbResults.map((article) => (
                    <div key={article._id || article.slug} className="rounded border border-slate-200 bg-slate-50 p-2 text-xs">
                      <div className="font-bold text-slate-800">{article.title}</div>
                      <div className="text-[11px] text-slate-500">{article.category} · {(article.tags || []).join(', ')}</div>
                      <p className="mt-1 line-clamp-2 text-slate-600">{article.body}</p>
                      <button onClick={() => insertArticle(article)} className="mt-2 rounded border border-emerald-200 bg-emerald-50 px-2 py-1 text-[11px] font-bold text-emerald-700">
                        Insert into reply
                      </button>
                    </div>
                  ))}
                  {kbResults.length === 0 && <div className="text-xs text-slate-400">No matching articles. Search or create one in KB admin.</div>}
                </div>
              </div>

              <div className="rounded-lg border border-slate-200 p-3 text-xs">
                <div className="font-bold text-slate-800">Related incidents & recent changes</div>
                <div className="mt-2 space-y-1">
                  {(detail.relatedTickets || []).map((row: any) => (
                    <div key={row.ticketId} className="flex justify-between gap-2 text-slate-600">
                      <span className="font-mono">{row.ticketId}</span>
                      <span className="truncate">{row.subject}</span>
                      <span>{row.status}</span>
                    </div>
                  ))}
                  {(detail.relatedTickets || []).length === 0 && <div className="text-slate-400">No related tickets.</div>}
                </div>
                <div className="mt-3 space-y-1">
                  {(detail.recentChanges || []).slice(0, 5).map((change: any) => (
                    <div key={change._id} className="text-slate-600">
                      <span className="font-mono text-[11px]">{change.action}</span> · {change.entity || 'record'} · {formatDate(change.at || change.createdAt)}
                    </div>
                  ))}
                  {(detail.recentChanges || []).length === 0 && <div className="text-slate-400">No recent audit changes.</div>}
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      <div className="bg-white rounded-xl border border-slate-200 shadow-sm p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-bold text-slate-900">CSAT Queue</h2>
            <p className="text-xs text-slate-500">Resolved tickets awaiting tenant feedback and recent ratings.</p>
          </div>
          <div className="flex flex-wrap gap-2 text-xs">
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">Responses: {csat?.summary?.responses ?? 0}</span>
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">Pending: {csat?.summary?.pending ?? 0}</span>
            <span className="rounded border border-slate-200 bg-slate-50 px-2 py-1">Avg: {csat?.summary?.average ?? 0}/5</span>
            <span className="rounded border border-rose-200 bg-rose-50 px-2 py-1 text-rose-700">Low scores: {csat?.summary?.lowScores ?? 0}</span>
          </div>
        </div>
        {csatLoading ? (
          <div className="p-4 text-center text-xs text-slate-400">Loading CSAT queue...</div>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2">
            <div>
              <div className="text-xs font-bold text-slate-800">Awaiting CSAT ({csat?.summary?.pending ?? 0})</div>
              <div className="mt-2 space-y-2">
                {(csat?.pending || []).map((row: any) => (
                  <div key={row.ticketId} className="rounded border border-amber-200 bg-amber-50 p-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono font-bold text-amber-900">{row.ticketId}</span>
                      <span className="text-amber-800">{row.assignedTo}</span>
                    </div>
                    <div className="text-amber-900">{row.subject}</div>
                    <div className="text-[11px] text-amber-700">Resolved {formatDate(row.resolvedAt)}</div>
                  </div>
                ))}
                {(csat?.pending || []).length === 0 && <div className="text-xs text-slate-400">No pending CSAT.</div>}
              </div>
            </div>
            <div>
              <div className="text-xs font-bold text-slate-800">Recent feedback</div>
              <div className="mt-2 space-y-2">
                {(csat?.recent || []).map((row: any) => (
                  <div key={row.ticketId} className="rounded border border-slate-200 p-2 text-xs">
                    <div className="flex justify-between gap-2">
                      <span className="font-mono font-bold text-slate-800">{row.ticketId}</span>
                      <span className="font-bold text-slate-900">{row.rating}/5</span>
                    </div>
                    <div className="text-slate-700">{row.subject}</div>
                    {row.comment && <div className="text-[11px] text-slate-500">“{row.comment}”</div>}
                    <div className="text-[11px] text-slate-400">{formatDate(row.submittedAt)}</div>
                  </div>
                ))}
                {(csat?.recent || []).length === 0 && <div className="text-xs text-slate-400">No CSAT responses yet.</div>}
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
