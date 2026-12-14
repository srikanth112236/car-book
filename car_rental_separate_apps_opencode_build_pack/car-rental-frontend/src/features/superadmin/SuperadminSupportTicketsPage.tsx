import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminSupportTicketsPage() {
  const toast = useToast();
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);
  const [commentText, setCommentText] = useState('');

  // Form State
  const [tenantName, setTenantName] = useState('');
  const [adminEmail, setAdminEmail] = useState('');
  const [subject, setSubject] = useState('');
  const [description, setDescription] = useState('');
  const [priority, setPriority] = useState('MEDIUM');
  const [submitting, setSubmitting] = useState(false);

  const fetchTickets = async () => {
    setLoading(true);
    try {
      const res = await api<any[]>('/superadmin/support-tickets');
      setTickets(res);
    } catch (err: any) {
      toast(err?.message || 'Failed to load support tickets', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTickets();
  }, []);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitting(true);
    try {
      await api('/superadmin/support-tickets', {
        method: 'POST',
        body: { tenantName, adminEmail, subject, description, priority },
      });
      toast('Support ticket created successfully!', 'ok');
      setShowCreateModal(false);
      setTenantName('');
      setAdminEmail('');
      setSubject('');
      setDescription('');
      fetchTickets();
    } catch (err: any) {
      toast(err?.message || 'Failed to create ticket', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleUpdateStatus = async (ticketId: string, nextStatus: string, assignedTo?: string) => {
    try {
      await api(`/superadmin/support-tickets/${ticketId}`, {
        method: 'PATCH',
        body: { status: nextStatus, assignedTo: assignedTo !== undefined ? assignedTo : 'Rahul Sharma (Support Engineer)' },
      });
      toast(`Ticket status updated to ${nextStatus.replace('_', ' ')}!`, 'ok');
      fetchTickets();
      setActiveTicket(null); // Auto close modal after action
    } catch (err: any) {
      toast(err?.message || 'Failed to update ticket status', 'danger');
    }
  };

  const handleUpdatePriority = async (ticketId: string, newPriority: string) => {
    try {
      await api(`/superadmin/support-tickets/${ticketId}`, {
        method: 'PATCH',
        body: { priority: newPriority },
      });
      toast(`Ticket priority updated to ${newPriority}!`, 'ok');
      fetchTickets();
      setActiveTicket(null);
    } catch (err: any) {
      toast(err?.message || 'Failed to update priority', 'danger');
    }
  };

  const handleDeleteTicket = async (ticketId: string) => {
    if (!window.confirm('Are you sure you want to delete this unassigned ticket? This cannot be undone.')) return;
    try {
      await api(`/superadmin/support-tickets/${ticketId}`, {
        method: 'DELETE',
      });
      toast('Support ticket deleted successfully!', 'ok');
      setActiveTicket(null);
      fetchTickets();
    } catch (err: any) {
      toast(err?.message || 'Cannot delete ticket: Action has already been taken or an engineer is assigned.', 'danger');
    }
  };

  const isDeletable = (t: any) => {
    const isAssigned = t.assignedTo && t.assignedTo !== 'Unassigned' && t.assignedTo.trim() !== '';
    const commentsCount = (t.comments || []).length;
    const hasStatusChange = t.status !== 'open';
    const hasStaffReply = (t.comments || []).some(
      (c: any) => c.senderRole === 'SUPPORT_ENGINEER' || c.senderRole === 'SUPERADMIN'
    );
    return !isAssigned && !hasStatusChange && !hasStaffReply && commentsCount <= 1;
  };

  const handleAddComment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!commentText || !activeTicket) return;

    try {
      const ticketId = activeTicket.ticketId || activeTicket._id;
      await api(`/superadmin/support-tickets/${ticketId}/comments`, {
        method: 'POST',
        body: {
          senderName: 'SuperAdmin Support Team',
          senderRole: 'SUPERADMIN',
          text: commentText,
        },
      });
      toast('Comment posted & tenant notified via in-app alert!', 'ok');
      setCommentText('');
      fetchTickets();
      setActiveTicket(null); // Auto close modal after action
    } catch (err: any) {
      toast(err?.message || 'Failed to post comment', 'danger');
    }
  };

  const handleEscalate = async (ticket: any) => {
    const reason = window.prompt('Escalation reason', 'Customer impact requires senior support') || '';
    try {
      await api(`/superadmin/support-tickets/${ticket._id || ticket.ticketId}/escalate`, {
        method: 'POST',
        body: { reason },
      });
      toast('Ticket escalated', 'ok');
      fetchTickets();
      setActiveTicket(null);
    } catch (err: any) {
      toast(err?.message || 'Failed to escalate ticket', 'danger');
    }
  };

  const breachedTickets = tickets.filter((t) => t.isFirstResponseBreached || t.isResolutionBreached);

  return (
    <div className="space-y-6 max-w-7xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="Platform Support & Ticket Center"
        description="Bi-directional support desk for Tenant Admins & SuperAdmin Staff. Guaranteed 6h First Response & 72h Resolution SLA Engine."
        actions={
          <Button onClick={() => setShowCreateModal(true)} className="bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs shadow">
            + Create Support Ticket
          </Button>
        }
      />

      {/* SLA Breach Alert Banner */}
      {breachedTickets.length > 0 && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-2xl flex items-center justify-between gap-4 text-red-900 shadow-sm animate-pulse">
          <div className="flex items-center gap-3">
            <span className="text-2xl">🚨</span>
            <div>
              <div className="font-bold text-sm">ATTENTION: {breachedTickets.length} Support Ticket(s) Exceeded SLA Deadlines!</div>
              <div className="text-xs text-red-700 mt-0.5">
                SLA Rule: First Response required within 6 hours • Ticket Resolution required within 72 hours (3 days).
              </div>
            </div>
          </div>
          <button
            onClick={() => setActiveTicket(breachedTickets[0])}
            className="px-3.5 py-1.5 bg-red-600 text-white text-xs font-bold rounded-lg shadow hover:bg-red-700 transition-all whitespace-nowrap"
          >
            Review Escalated Ticket ⚡
          </button>
        </div>
      )}

      {loading ? (
        <div className="py-12 text-center text-xs text-slate-500">Loading support ticket queue...</div>
      ) : (
        <div className="bg-white border border-slate-200 rounded-2xl overflow-hidden shadow-sm">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs text-slate-800">
              <thead className="bg-slate-50 text-[10px] uppercase tracking-wider text-slate-600 border-b border-slate-200 font-bold">
                <tr>
                  <th className="py-3 px-4">Ticket ID</th>
                  <th className="py-3 px-4">Tenant Company</th>
                  <th className="py-3 px-4">Subject & Priority</th>
                  <th className="py-3 px-4">SLA Countdown</th>
                  <th className="py-3 px-4">Assigned Engineer</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {tickets.map((ticket) => {
                  const id = ticket._id || ticket.ticketId;
                  const deletable = isDeletable(ticket);
                  return (
                    <tr key={id} className={`hover:bg-slate-50 transition-colors ${ticket.isFirstResponseBreached || ticket.isResolutionBreached ? 'bg-red-50/50' : ''}`}>
                      <td className="py-3.5 px-4 font-mono font-bold text-slate-900">
                        {ticket.ticketId || ticket.ticketNumber}
                      </td>
                      <td className="py-3.5 px-4">
                        <div className="font-semibold text-slate-900">{ticket.tenantName}</div>
                        <div className="text-[11px] text-slate-500">{ticket.adminEmail}</div>
                      </td>
                      <td className="py-3.5 px-4 max-w-xs">
                        <div className="font-bold text-slate-900 truncate">{ticket.subject}</div>
                        <div className="flex items-center gap-2 mt-0.5">
                          <span className="text-[11px] text-indigo-600 font-medium">{ticket.category || 'General'}</span>
                          <span className={`text-[10px] font-bold px-1.5 py-0.5 rounded uppercase ${
                            ticket.priority === 'URGENT' ? 'bg-red-100 text-red-800 border border-red-200' :
                            ticket.priority === 'HIGH' ? 'bg-orange-100 text-orange-800 border border-orange-200' :
                            'bg-slate-100 text-slate-700'
                          }`}>
                            {ticket.priority || 'MEDIUM'}
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4">
                        {ticket.isFirstResponseBreached ? (
                          <span className="px-2 py-0.5 bg-red-100 text-red-800 text-[10px] font-bold rounded-md border border-red-300">
                            ⚠️ 6h Response Breached
                          </span>
                        ) : ticket.isResolutionBreached ? (
                          <span className="px-2 py-0.5 bg-red-100 text-red-800 text-[10px] font-bold rounded-md border border-red-300">
                            🚨 72h Resolution Breached
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 bg-slate-100 text-slate-700 text-[10px] font-medium rounded-md border border-slate-200">
                            ⏱️ {ticket.firstResponseHoursLeft ?? 5}h 1st Response • {ticket.resolutionHoursLeft ?? 70}h Resolution
                          </span>
                        )}
                      </td>
                      <td className="py-3.5 px-4">
                        <select
                          value={ticket.assignedTo || ''}
                          onChange={(e) => handleUpdateStatus(id, ticket.status, e.target.value)}
                          className="px-2 py-1 bg-slate-50 border border-slate-300 rounded text-xs focus:ring-1 focus:ring-indigo-500 font-medium"
                        >
                          <option value="">Unassigned</option>
                          <option value="Rahul Sharma (Support Engineer)">Rahul Sharma (Engineer)</option>
                          <option value="Priya Verma (Billing Support)">Priya Verma (Billing)</option>
                          <option value="SuperAdmin Core Team">SuperAdmin Core</option>
                        </select>
                      </td>
                      <td className="py-3.5 px-4">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase border ${
                            ticket.status === 'open'
                              ? 'bg-amber-100 text-amber-800 border-amber-300'
                              : ticket.status === 'in_progress'
                              ? 'bg-blue-100 text-blue-800 border-blue-300'
                              : ticket.status === 'cancelled'
                              ? 'bg-rose-100 text-rose-800 border-rose-300'
                              : 'bg-emerald-100 text-emerald-800 border-emerald-300'
                          }`}
                        >
                          {ticket.status.replace('_', ' ')}
                        </span>
                        {ticket.escalationLevel > 0 && (
                          <div className="mt-1 text-[10px] font-bold text-rose-700">
                            Escalation L{ticket.escalationLevel}
                          </div>
                        )}
                        {ticket.csatRating && (
                          <div className="mt-1 text-[10px] text-amber-700 font-bold">
                            CSAT {ticket.csatRating}/5
                          </div>
                        )}
                      </td>
                      <td className="py-3.5 px-4 text-right space-x-1.5">
                        <button
                          onClick={() => setActiveTicket(ticket)}
                          className="px-2.5 py-1.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 font-bold text-xs rounded-lg transition-all"
                        >
                          Manage 💬
                        </button>
                        <button
                          disabled={!deletable}
                          title={deletable ? 'Delete Ticket' : 'Cannot Delete: Ticket is assigned or has activity'}
                          onClick={() => handleDeleteTicket(id)}
                          className={`px-2 py-1.5 text-xs font-bold rounded-lg transition-all ${
                            deletable
                              ? 'bg-red-50 hover:bg-red-100 text-red-600 border border-red-200'
                              : 'bg-slate-100 text-slate-400 cursor-not-allowed border border-slate-200'
                          }`}
                        >
                          🗑️
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Ticket Discussion & Management Modal */}
      {activeTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-2xl w-full p-6 space-y-4 max-h-[90vh] flex flex-col">
            <div className="flex justify-between items-start border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-mono font-bold text-indigo-600">{activeTicket.ticketId || activeTicket.ticketNumber}</span>
                <h2 className="text-lg font-bold text-slate-900">{activeTicket.subject}</h2>
                <div className="text-xs text-slate-500 mt-0.5">
                  Tenant: <strong className="text-slate-800">{activeTicket.tenantName}</strong> ({activeTicket.adminEmail})
                </div>
              </div>
              <button onClick={() => setActiveTicket(null)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {/* Actions Bar Pill */}
            <div className="p-3 bg-slate-50 rounded-xl border border-slate-200 flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-2">
                <span>Status: <strong className="text-slate-900 capitalize">{activeTicket.status?.replace('_', ' ')}</strong></span>
                <span>•</span>
                <span>Priority:</span>
                <select
                  value={activeTicket.priority || 'MEDIUM'}
                  onChange={(e) => handleUpdatePriority(activeTicket._id || activeTicket.ticketId, e.target.value)}
                  className="px-2 py-0.5 bg-white border border-slate-300 rounded font-bold text-xs"
                >
                  <option value="LOW">LOW</option>
                  <option value="MEDIUM">MEDIUM</option>
                  <option value="HIGH">HIGH</option>
                  <option value="URGENT">URGENT</option>
                </select>
              </div>
              <div className="flex items-center gap-2 flex-wrap">
                <button
                  onClick={() => handleUpdateStatus(activeTicket._id || activeTicket.ticketId, 'in_progress')}
                  className="px-2.5 py-1 bg-blue-100 hover:bg-blue-200 text-blue-800 font-bold text-[11px] rounded"
                >
                  In Progress
                </button>
                <button
                  onClick={() => handleUpdateStatus(activeTicket._id || activeTicket.ticketId, 'resolved')}
                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-[11px] rounded shadow-sm"
                >
                  Resolved ✓
                </button>
                <button
                  onClick={() => handleEscalate(activeTicket)}
                  className="px-2.5 py-1 bg-orange-100 hover:bg-orange-200 text-orange-800 font-bold text-[11px] rounded"
                >
                  Escalate ⚡
                </button>
                <button
                  onClick={() => handleUpdateStatus(activeTicket._id || activeTicket.ticketId, 'cancelled')}
                  className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 font-bold text-[11px] rounded"
                >
                  Cancel ❌
                </button>
                <button
                  disabled={!isDeletable(activeTicket)}
                  title={isDeletable(activeTicket) ? 'Delete Ticket' : 'Cannot Delete: Ticket is assigned or has activity'}
                  onClick={() => handleDeleteTicket(activeTicket._id || activeTicket.ticketId)}
                  className={`px-2.5 py-1 font-bold text-[11px] rounded transition-all ${
                    isDeletable(activeTicket)
                      ? 'bg-red-600 hover:bg-red-700 text-white shadow-sm'
                      : 'bg-slate-200 text-slate-400 cursor-not-allowed'
                  }`}
                >
                  Delete 🗑️
                </button>
              </div>
            </div>

            {/* Conversation Thread */}
            <div className="flex-1 overflow-y-auto space-y-3 p-1 max-h-60">
              {(activeTicket.comments || []).length === 0 ? (
                <div className="p-4 text-center text-xs text-slate-400">No messages in thread yet.</div>
              ) : (
                (activeTicket.comments || []).map((msg: any, idx: number) => (
                  <div
                    key={idx}
                    className={`p-3.5 rounded-xl text-xs border ${
                      msg.senderRole === 'SUPERADMIN' || msg.senderRole === 'SUPPORT_ENGINEER'
                        ? 'bg-indigo-50 border-indigo-100 text-indigo-900 ml-6'
                        : 'bg-slate-50 border-slate-200 text-slate-900 mr-6'
                    }`}
                  >
                    <div className="flex justify-between items-center text-[10px] font-bold text-slate-500 mb-1">
                      <span>{msg.senderName} ({msg.senderRole})</span>
                      <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                ))
              )}
            </div>

            {/* Post Reply Form */}
            <form onSubmit={handleAddComment} className="space-y-3 pt-2 border-t border-slate-100">
              <Textarea
                required
                rows={2}
                placeholder="Write reply message to tenant admin..."
                value={commentText}
                onChange={(e) => setCommentText(e.target.value)}
                className="text-xs border-slate-300"
              />
              <div className="flex justify-between items-center">
                <span className="text-[11px] text-slate-400">Notifies tenant via in-app alert</span>
                <Button type="submit" className="bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-bold px-4 py-2">
                  Send Support Reply ✉️
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* New Ticket Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl shadow-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">Create Platform Support Ticket</h2>
              <button onClick={() => setShowCreateModal(false)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>
            <form onSubmit={handleCreateTicket} className="space-y-4">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Tenant Company</label>
                  <Input required placeholder="Apex Mobility" value={tenantName} onChange={(e) => setTenantName(e.target.value)} />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Admin Email</label>
                  <Input required type="email" placeholder="admin@apex.com" value={adminEmail} onChange={(e) => setAdminEmail(e.target.value)} />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
                <Input required placeholder="Issue subject" value={subject} onChange={(e) => setSubject(e.target.value)} />
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">Description</label>
                <Textarea required rows={3} placeholder="Detailed issue description..." value={description} onChange={(e) => setDescription(e.target.value)} />
              </div>
              <div className="flex justify-end gap-3 pt-2">
                <Button type="button" variant="secondary" onClick={() => setShowCreateModal(false)}>Cancel</Button>
                <Button type="submit" className="bg-indigo-600 text-white font-bold" disabled={submitting}>Submit Ticket</Button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
