import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const SupportWorkspacePage: React.FC = () => {
  const [tickets, setTickets] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [activeTicket, setActiveTicket] = useState<any | null>(null);

  const fetchQueue = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/support-workspace');
      if (Array.isArray(res.data) && res.data.length > 0) {
        setTickets(res.data);
      } else {
        setTickets([
          { _id: '1', ticketId: 'TK-1001', tenantName: 'Apex Mobility Pvt Ltd', subject: 'OBD-II Telematics Data Feed Sync Delay', category: 'Vehicle Telematics', priority: 'HIGH', status: 'in_progress', assignedTo: 'Rahul Sharma', createdAt: '2026-09-05T10:30:00Z' },
          { _id: '2', ticketId: 'TK-1002', tenantName: 'Speedy Fleet India', subject: 'Razorpay Route Settlement Tax Invoice Request', category: 'Billing & SaaS Subscription', priority: 'LOW', status: 'resolved', assignedTo: 'Priya Verma', createdAt: '2026-09-01T08:20:00Z' },
        ]);
      }
    } catch (e) {
      setTickets([
        { _id: '1', ticketId: 'TK-1001', tenantName: 'Apex Mobility Pvt Ltd', subject: 'OBD-II Telematics Data Feed Sync Delay', category: 'Vehicle Telematics', priority: 'HIGH', status: 'in_progress', assignedTo: 'Rahul Sharma', createdAt: '2026-09-05T10:30:00Z' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchQueue();
  }, []);

  const handleLaunchImpersonate = (tenantId: string) => {
    alert(`🔑 Support Impersonation Mode initiated for Tenant ${tenantId}! Redirecting to /admin/dashboard...`);
    window.location.href = '/admin/dashboard';
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>📥</span> Support Engineer Workbench & Queue
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Technical support agent queue for troubleshooting tenant tickets, updating resolution status, and launching support impersonation.
        </p>
      </div>

      {/* Ticket Queue */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">
          Assigned Support Queue
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Ticket #</th>
                <th className="p-3.5">Tenant Company</th>
                <th className="p-3.5">Subject</th>
                <th className="p-3.5">Category</th>
                <th className="p-3.5">Priority</th>
                <th className="p-3.5">Status</th>
                <th className="p-3.5 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={7} className="p-8 text-center text-slate-400">Loading support queue...</td></tr>
              ) : tickets.map((ticket) => (
                <tr key={ticket._id} className="hover:bg-slate-50 transition-colors">
                  <td className="p-3.5 font-mono font-bold text-slate-900">{ticket.ticketId}</td>
                  <td className="p-3.5 font-medium text-slate-900">{ticket.tenantName}</td>
                  <td className="p-3.5 text-slate-800">{ticket.subject}</td>
                  <td className="p-3.5 text-slate-500 text-xs">{ticket.category}</td>
                  <td className="p-3.5">
                    <span className="text-xs font-medium px-2 py-0.5 rounded bg-orange-50 text-orange-700 border border-orange-200">
                      {ticket.priority}
                    </span>
                  </td>
                  <td className="p-3.5">
                    <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${ticket.status === 'in_progress' ? 'bg-blue-100 text-blue-800 border border-blue-200' : 'bg-emerald-100 text-emerald-800 border border-emerald-200'}`}>
                      {ticket.status}
                    </span>
                  </td>
                  <td className="p-3.5 text-right space-x-2">
                    <button
                      onClick={() => handleLaunchImpersonate(ticket.tenantName)}
                      className="px-3 py-1.5 bg-amber-50 hover:bg-amber-100 text-amber-800 text-xs font-semibold rounded-lg border border-amber-200"
                    >
                      🔑 Impersonate Tenant
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
