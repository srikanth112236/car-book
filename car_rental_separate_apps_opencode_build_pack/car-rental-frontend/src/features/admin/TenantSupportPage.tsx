import React, { useEffect, useState, useMemo } from 'react';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';

export const TenantSupportPage: React.FC = () => {
  const user = useAuthStore((s) => s.user);
  const tenantId = useMemo(() => user?.companyId || 'default_tenant', [user?.companyId]);
  const tenantName = useMemo(() => (user as any)?.companyName || (user as any)?.tenant?.name || user?.name || 'Fleet Operator', [user]);
  const adminEmail = useMemo(() => user?.email || 'admin@apexmobility.com', [user?.email]);
  const senderName = useMemo(() => user?.name || user?.email?.split('@')[0] || 'Fleet Admin', [user]);

  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<'all' | 'open' | 'resolved'>('all');
  const [showModal, setShowModal] = useState(false);
  const [submittedSuccess, setSubmittedSuccess] = useState<string | null>(null);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);

  // Form State
  const [subject, setSubject] = useState('');
  const [category, setCategory] = useState('Billing & SaaS Subscription');
  const [priority, setPriority] = useState('MEDIUM');
  const [message, setMessage] = useState('');
  const [replyText, setReplyText] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const fetchTickets = async () => {
    try {
      setLoading(true);
      const res = await api.get(`/superadmin/tenant-support/${encodeURIComponent(tenantId)}`);
      if (Array.isArray(res.data)) {
        setTickets(res.data);
      }
    } catch (e) {
      // API fallback
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTickets();
  }, [tenantId]);

  const handleCreateTicket = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!subject || !message) return;
    setSubmitting(true);
    setFormError(null);

    try {
      const res = await api.post<any>('/superadmin/tenant-support', {
        tenantId,
        companyId: tenantId,
        tenantName,
        adminEmail,
        subject,
        category,
        priority,
        message,
        senderName,
      });
      
      const ticketObj = res.data;
      const createdId = ticketObj?.ticketId || ticketObj?.ticketNumber || 'TK-100X';
      setSubmittedSuccess(createdId);
      setSubject('');
      setMessage('');
      fetchTickets();
    } catch (err: any) {
      const errMsg = err?.response?.data?.message || err?.message || 'Failed to submit support ticket. Please try again.';
      setFormError(errMsg);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCloseModal = () => {
    setShowModal(false);
    setSubmittedSuccess(null);
    setFormError(null);
    setSubject('');
    setMessage('');
    fetchTickets();
  };

  const handlePostReply = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!replyText || !activeTicket) return;

    try {
      const id = activeTicket.ticketId || activeTicket._id;
      await api.post(`/superadmin/support-tickets/${id}/comments`, {
        senderName,
        senderRole: 'TENANT_ADMIN',
        text: replyText,
      });
      setReplyText('');
      setActiveTicket(null);
      fetchTickets();
    } catch (err) {
      setActiveTicket(null);
      fetchTickets();
    }
  };

  const isDeletable = (t: any) => {
    const isAssigned = t.assignedTo && t.assignedTo !== 'Unassigned' && t.assignedTo.trim() !== '';
    const commentsCount = (t.comments || t.messages || []).length;
    const hasStatusChange = t.status !== 'open';
    const hasStaffReply = (t.comments || t.messages || []).some(
      (c: any) => c.senderRole === 'SUPPORT_ENGINEER' || c.senderRole === 'SUPERADMIN'
    );
    return !isAssigned && !hasStatusChange && !hasStaffReply && commentsCount <= 1;
  };

  const handleDeleteTicket = async (id: string) => {
    if (!window.confirm('Are you sure you want to delete this ticket? This action cannot be undone.')) return;
    try {
      await api.delete(`/superadmin/support-tickets/${id}`);
      alert('Ticket deleted successfully!');
      setActiveTicket(null);
      fetchTickets();
    } catch (err: any) {
      alert(err?.response?.data?.message || err?.message || 'Cannot delete ticket: Action has already been taken or an engineer is assigned.');
    }
  };

  const handleCancelTicket = async (id: string) => {
    if (!window.confirm('Are you sure you want to cancel this support ticket?')) return;
    try {
      await api.patch(`/superadmin/support-tickets/${id}`, { status: 'cancelled' });
      alert('Ticket cancelled successfully.');
      setActiveTicket(null);
      fetchTickets();
    } catch (err: any) {
      alert(err?.response?.data?.message || err?.message || 'Failed to cancel ticket.');
    }
  };

  const handleReopenTicket = async (id: string) => {
    try {
      await api.patch(`/superadmin/support-tickets/${id}`, { status: 'open' });
      alert('Ticket re-opened successfully!');
      setActiveTicket(null);
      fetchTickets();
    } catch (err: any) {
      alert(err?.response?.data?.message || err?.message || 'Failed to re-open ticket.');
    }
  };

  const handleSubmitCsat = async (ticket: any) => {
    const rating = Number(window.prompt('Rate support from 1 to 5', '5') || 0);
    if (!Number.isInteger(rating) || rating < 1 || rating > 5) return;
    const comment = window.prompt('Optional comment', '') || '';
    try {
      await api.post(`/superadmin/support-tickets/${ticket._id || ticket.ticketId}/csat`, {
        rating,
        comment,
      });
      alert('Thank you. Your CSAT rating has been recorded.');
      fetchTickets();
    } catch (err: any) {
      alert(err?.response?.data?.message || err?.message || 'Failed to submit CSAT');
    }
  };

  const filteredTickets = tickets.filter((t) => {
    if (filter === 'open') return t.status === 'open' || t.status === 'in_progress';
    if (filter === 'resolved') return t.status === 'resolved' || t.status === 'closed';
    return true;
  });

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
            <span>🎧</span> Tenant Support & Help Desk
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Guaranteed 6-hour first response & 3-day resolution SLA. Submit ticket queries directly to SuperAdmin technical support engineers.
          </p>
        </div>
        <button
          onClick={() => { setShowModal(true); setSubmittedSuccess(null); }}
          className="px-4 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-lg font-medium text-sm transition-all shadow-sm flex items-center gap-2"
        >
          <span>➕</span> Submit Support Ticket
        </button>
      </div>

      {/* Filter Tabs */}
      <div className="flex items-center gap-2 mb-6 border-b border-slate-200 pb-3">
        {(['all', 'open', 'resolved'] as const).map((tab) => (
          <button
            key={tab}
            onClick={() => setFilter(tab)}
            className={`px-4 py-2 text-sm font-medium rounded-lg capitalize transition-all ${
              filter === tab
                ? 'bg-blue-50 text-blue-700 border border-blue-200 shadow-sm'
                : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
            }`}
          >
            {tab} Tickets ({tickets.filter((t) => (tab === 'all' ? true : tab === 'open' ? t.status !== 'resolved' : t.status === 'resolved')).length})
          </button>
        ))}
      </div>

      {/* Ticket List */}
      <div className="space-y-4">
        {loading ? (
          <div className="p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">Loading support tickets...</div>
        ) : filteredTickets.length === 0 ? (
          <div className="p-12 text-center text-slate-500 bg-white rounded-xl border border-slate-200">
            No support tickets found for this filter.
          </div>
        ) : (
          filteredTickets.map((ticket) => {
            const id = ticket._id || ticket.ticketId;
            const deletable = isDeletable(ticket);
            const isCancelled = ticket.status === 'cancelled';
            return (
              <div
                key={id}
                className="p-5 bg-white rounded-xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
              >
                <div className="space-y-1.5 flex-1">
                  <div className="flex items-center gap-3 flex-wrap">
                    <span className="text-xs font-mono font-bold bg-slate-100 text-slate-700 px-2.5 py-0.5 rounded border border-slate-200">
                      {ticket.ticketId || ticket.ticketNumber}
                    </span>
                    <h3 className="font-semibold text-slate-900 text-base">{ticket.subject}</h3>
                    <span
                      className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${
                        ticket.status === 'open'
                          ? 'bg-amber-100 text-amber-800 border border-amber-200'
                          : ticket.status === 'in_progress'
                          ? 'bg-blue-100 text-blue-800 border border-blue-200'
                          : ticket.status === 'cancelled'
                          ? 'bg-rose-100 text-rose-800 border border-rose-200'
                          : 'bg-emerald-100 text-emerald-800 border border-emerald-200'
                      }`}
                    >
                      {ticket.status.replace('_', ' ')}
                    </span>
                    <span
                      className={`text-xs font-medium px-2 py-0.5 rounded ${
                        ticket.priority === 'URGENT'
                          ? 'bg-red-50 text-red-700 border border-red-200'
                          : ticket.priority === 'HIGH'
                          ? 'bg-orange-50 text-orange-700 border border-orange-200'
                          : 'bg-slate-50 text-slate-600 border border-slate-200'
                      }`}
                    >
                      {ticket.priority || 'MEDIUM'} Priority
                    </span>
                  </div>
                  <div className="flex items-center gap-4 text-xs text-slate-500 pt-1">
                    <span>Category: <strong className="text-slate-700">{ticket.category || 'General'}</strong></span>
                    <span>•</span>
                    <span>Assigned: <strong className="text-slate-700">{ticket.assignedTo || 'Unassigned'}</strong></span>
                    <span>•</span>
                    <span>Messages: <strong className="text-slate-700">{(ticket.comments || ticket.messages || []).length || 1}</strong></span>
                  </div>
                </div>
                <div className="flex items-center gap-2 flex-wrap self-start md:self-center">
                  <button
                    onClick={() => setActiveTicket(ticket)}
                    className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 rounded-lg text-xs font-bold transition-all"
                  >
                    Thread 💬
                  </button>
                  {!isCancelled && ticket.status !== 'resolved' && ticket.status !== 'closed' && (
                    <button
                      onClick={() => handleCancelTicket(id)}
                      className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-lg text-xs font-bold transition-all border border-rose-200"
                    >
                      Cancel ❌
                    </button>
                  )}
                  {(ticket.status === 'resolved' || ticket.status === 'closed') && !ticket.csatRating && (
                    <button
                      onClick={() => handleSubmitCsat(ticket)}
                      className="px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 rounded-lg text-xs font-bold transition-all border border-amber-200"
                    >
                      Rate support ⭐
                    </button>
                  )}
                  {ticket.csatRating && (
                    <span className="px-3 py-2 bg-amber-50 text-amber-800 rounded-lg text-xs font-bold border border-amber-200">
                      CSAT {ticket.csatRating}/5
                    </span>
                  )}
                  {(isCancelled || ticket.status === 'resolved' || ticket.status === 'closed') && (
                    <button
                      onClick={() => handleReopenTicket(id)}
                      className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold transition-all border border-slate-200"
                    >
                      Re-Open 🔄
                    </button>
                  )}
                  <button
                    disabled={!deletable}
                    title={deletable ? 'Delete Ticket' : 'Cannot Delete: Ticket is assigned or has activity'}
                    onClick={() => handleDeleteTicket(id)}
                    className={`px-3 py-2 text-xs font-bold rounded-lg transition-all border ${
                      deletable
                        ? 'bg-red-50 hover:bg-red-100 text-red-600 border-red-200'
                        : 'bg-slate-100 text-slate-400 cursor-not-allowed border-slate-200'
                    }`}
                  >
                    Delete 🗑️
                  </button>
                </div>
              </div>
            );
          })
        )}
      </div>

      {/* New Ticket Modal with In-Modal Confirmation */}
      {showModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-lg w-full p-6 space-y-4">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <h2 className="text-lg font-bold text-slate-900">Submit Support Ticket</h2>
              <button onClick={handleCloseModal} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
            </div>

            {submittedSuccess ? (
              <div className="p-6 text-center space-y-4 bg-emerald-50 border border-emerald-200 rounded-xl my-2">
                <div className="text-4xl">🎉</div>
                <h3 className="text-base font-bold text-emerald-900">Ticket Submitted Successfully!</h3>
                <p className="text-xs text-emerald-700 leading-relaxed">
                  Your support ticket <strong className="font-mono font-bold">{submittedSuccess}</strong> has been received by SuperAdmin technical support.
                </p>
                <div className="text-[11px] text-emerald-600 font-medium">SLA Guarantee: First response within 6 hours.</div>
                <button
                  onClick={handleCloseModal}
                  className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg font-bold text-xs shadow transition-all"
                >
                  Close & View Ticket in Roster ✓
                </button>
              </div>
            ) : (
              <form onSubmit={handleCreateTicket} className="space-y-4">
                {formError && (
                  <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-xs text-red-700 font-medium">
                    ⚠️ {formError}
                  </div>
                )}
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Subject</label>
                  <input
                    type="text"
                    required
                    placeholder="e.g. Fastag toll deduction discrepancy"
                    value={subject}
                    onChange={(e) => setSubject(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Category</label>
                    <select
                      value={category}
                      onChange={(e) => setCategory(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option value="Billing & SaaS Subscription">Billing & SaaS</option>
                      <option value="Vehicle Telematics">OBD-II Telematics</option>
                      <option value="Booking Engine">Booking Engine</option>
                      <option value="KYC Verification">Self-Drive KYC OCR</option>
                      <option value="Custom Branding">Branding & Mobile App</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-slate-700 mb-1">Priority</label>
                    <select
                      value={priority}
                      onChange={(e) => setPriority(e.target.value)}
                      className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                    >
                      <option value="LOW">Low</option>
                      <option value="MEDIUM">Medium</option>
                      <option value="HIGH">High</option>
                      <option value="URGENT">Urgent SLA</option>
                    </select>
                  </div>
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">Message / Issue Details</label>
                  <textarea
                    required
                    rows={4}
                    placeholder="Describe your query or technical issue in detail..."
                    value={message}
                    onChange={(e) => setMessage(e.target.value)}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
                  />
                </div>
                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={handleCloseModal}
                    className="px-4 py-2 text-slate-600 hover:bg-slate-100 text-sm rounded-lg font-medium"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={submitting}
                    className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white text-sm rounded-lg font-medium shadow-sm disabled:opacity-50"
                  >
                    {submitting ? 'Submitting...' : 'Submit Ticket'}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Discussion Thread & Reply Modal */}
      {activeTicket && (
        <div className="fixed inset-0 z-50 bg-slate-900/40 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="bg-white rounded-xl shadow-2xl border border-slate-200 max-w-xl w-full p-6 space-y-4 max-h-[85vh] flex flex-col">
            <div className="flex justify-between items-center border-b border-slate-100 pb-3">
              <div>
                <span className="text-xs font-mono font-bold text-blue-600">{activeTicket.ticketId || activeTicket.ticketNumber}</span>
                <h2 className="text-base font-bold text-slate-900">{activeTicket.subject}</h2>
              </div>
              <div className="flex items-center gap-2">
                {activeTicket.status !== 'cancelled' && activeTicket.status !== 'resolved' && (
                  <button
                    onClick={() => handleCancelTicket(activeTicket._id || activeTicket.ticketId)}
                    className="px-2.5 py-1 bg-rose-100 hover:bg-rose-200 text-rose-800 text-xs font-bold rounded"
                  >
                    Cancel ❌
                  </button>
                )}
                {isDeletable(activeTicket) && (
                  <button
                    onClick={() => handleDeleteTicket(activeTicket._id || activeTicket.ticketId)}
                    className="px-2.5 py-1 bg-red-600 hover:bg-red-700 text-white text-xs font-bold rounded shadow-sm"
                  >
                    Delete 🗑️
                  </button>
                )}
                <button onClick={() => setActiveTicket(null)} className="text-slate-400 hover:text-slate-600 text-xl font-bold">×</button>
              </div>
            </div>
            <div className="flex-1 overflow-y-auto space-y-3 p-1">
              {(activeTicket.comments || activeTicket.messages || []).map((msg: any, i: number) => {
                const isStaff = msg.senderRole === 'SUPPORT_ENGINEER' || msg.senderRole === 'SUPERADMIN' || msg.sender?.includes('Support') || msg.sender?.includes('SuperAdmin');
                return (
                  <div key={i} className={`p-3.5 rounded-xl border text-sm ${isStaff ? 'bg-blue-50 border-blue-100 text-blue-900 ml-4' : 'bg-slate-50 border-slate-200 text-slate-900 mr-4'}`}>
                    <div className="flex justify-between items-center text-xs font-semibold text-slate-500 mb-1">
                      <span>{msg.senderName || msg.sender} ({msg.senderRole || (isStaff ? 'SUPPORT_ENGINEER' : 'TENANT_ADMIN')})</span>
                      <span>{new Date(msg.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>
                    </div>
                    <p className="whitespace-pre-wrap">{msg.text}</p>
                  </div>
                );
              })}
            </div>
            <form onSubmit={handlePostReply} className="pt-2 border-t border-slate-100 space-y-2">
              <textarea
                required
                rows={2}
                placeholder="Write reply to support engineer..."
                value={replyText}
                onChange={(e) => setReplyText(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-sm focus:ring-2 focus:ring-blue-500 focus:outline-none"
              />
              <div className="flex justify-end gap-2">
                <button type="button" onClick={() => setActiveTicket(null)} className="px-3 py-1.5 bg-slate-200 text-slate-800 text-xs font-medium rounded-lg">Close</button>
                <button type="submit" className="px-4 py-1.5 bg-blue-600 text-white text-xs font-bold rounded-lg shadow-sm">Send Reply ✉️</button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
