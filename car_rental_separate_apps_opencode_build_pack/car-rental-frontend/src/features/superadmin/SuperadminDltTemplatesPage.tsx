import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const SuperadminDltTemplatesPage: React.FC = () => {
  const [templates, setTemplates] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchTemplates = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/dlt-templates');
      if (Array.isArray(res.data)) {
        setTemplates(res.data);
      }
    } catch (e) {
      setTemplates([
        { id: 'dlt-1', provider: 'DLT SMS (VDASNK)', templateName: 'OTP Authentication', templateId: '14071618291028374', entityId: '100129384726', sampleText: 'Your verification OTP for car booking is {#var#}. Valid for 10 mins.', status: 'APPROVED' },
        { id: 'dlt-2', provider: 'DLT SMS (VDASNK)', templateName: 'Booking Confirmation', templateId: '14071618291028999', entityId: '100129384726', sampleText: 'Booking {#var#} confirmed! Vehicle: {#var#}, Pickup: {#var#}.', status: 'APPROVED' },
        { id: 'dlt-3', provider: 'WhatsApp Cloud API', templateName: 'rental_agreement_signed', category: 'UTILITY', language: 'en_US', sampleText: 'Hello {{1}}, your digital rental contract for vehicle {{2}} is ready.', status: 'APPROVED' },
        { id: 'dlt-4', provider: 'WhatsApp Cloud API', templateName: 'payment_reminder_v2', category: 'PAYMENT', language: 'en_US', sampleText: 'Dear {{1}}, your monthly subscription invoice of {{2}} is due.', status: 'PENDING_APPROVAL' },
      ]);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchTemplates();
  }, []);

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>📲</span> Govt DLT SMS & WhatsApp Template Approval Hub
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Manage TRAI DLT Entity registration (`VDASNK`), approved SMS template IDs, and Meta WhatsApp Business Cloud API message templates across all tenants.
        </p>
      </div>

      {/* Templates Table */}
      <div className="bg-white rounded-xl border border-slate-200 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-slate-100 font-semibold text-slate-900 text-sm">
          Approved Messaging Templates
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm text-slate-600">
            <thead className="bg-slate-50 text-xs font-semibold uppercase text-slate-500 border-b border-slate-200">
              <tr>
                <th className="p-3.5">Gateway Provider</th>
                <th className="p-3.5">Template Name</th>
                <th className="p-3.5">Template ID / Code</th>
                <th className="p-3.5">Sample Message Text</th>
                <th className="p-3.5">Approval Status</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {loading ? (
                <tr><td colSpan={5} className="p-8 text-center text-slate-400">Loading DLT templates...</td></tr>
              ) : templates.map((tmpl) => (
                <tr key={tmpl.id} className="hover:bg-slate-50 transition-colors">
                  <td className="p-3.5 font-semibold text-slate-900">{tmpl.provider}</td>
                  <td className="p-3.5 text-slate-800 font-medium">{tmpl.templateName}</td>
                  <td className="p-3.5 font-mono text-xs text-blue-600">{tmpl.templateId || tmpl.category}</td>
                  <td className="p-3.5 text-xs text-slate-600 max-w-xs truncate">{tmpl.sampleText}</td>
                  <td className="p-3.5">
                    <span className={`text-xs font-semibold px-2.5 py-0.5 rounded-full capitalize ${tmpl.status === 'APPROVED' ? 'bg-emerald-100 text-emerald-800 border border-emerald-200' : 'bg-amber-100 text-amber-800 border border-amber-200'}`}>
                      {tmpl.status}
                    </span>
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
