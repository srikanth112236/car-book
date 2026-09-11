import React, { useState } from 'react';
import { useToast } from '@/shared/components/feedback/Toast';

export const SuperadminBrandingPage: React.FC = () => {
  const toast = useToast();
  const [loading, setLoading] = useState(false);
  const [branding, setBranding] = useState({
    appName: 'VedaSynk Fleet & Mobility',
    logoUrl: 'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?w=150&auto=format&fit=crop&q=60',
    supportEmail: 'support@vedasynk.com',
    supportPhone: '+91 98765 43210',
    currencySymbol: '₹',
    primaryColor: '#4F46E5',
    footerText: '© 2026 VedaSynk Applications India Pvt Ltd. All rights reserved.',
  });

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (loading) return;
    setLoading(true);

    try {
      // Simulate/Persist branding update
      await new Promise((res) => setTimeout(res, 800));
      localStorage.setItem('superadmin_branding', JSON.stringify(branding));
      toast('Platform branding updated successfully across all portals!', 'ok');
    } catch {
      toast('Failed to save platform branding settings', 'danger');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="p-6 space-y-6 max-w-6xl mx-auto bg-slate-50 min-h-screen text-slate-900">
      {/* Header */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm flex justify-between items-center">
        <div>
          <span className="text-xs uppercase tracking-wider font-bold text-indigo-700 bg-indigo-50 px-3 py-1 rounded-full border border-indigo-200">
            White-Label & System Aesthetics
          </span>
          <h1 className="text-2xl font-extrabold text-slate-900 mt-2">Platform Branding Console</h1>
          <p className="text-xs text-slate-500 mt-1">
            Customize system logo, portal header text, default Indian currency (₹), and support metadata globally.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Settings Form */}
        <div className="lg:col-span-2 bg-white border border-slate-200 rounded-2xl p-6 shadow-sm">
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Platform / App Name
              </label>
              <input
                type="text"
                value={branding.appName}
                onChange={(e) => setBranding({ ...branding, appName: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                required
              />
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Logo URL (SVG / PNG)
              </label>
              <input
                type="url"
                value={branding.logoUrl}
                onChange={(e) => setBranding({ ...branding, logoUrl: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                required
              />
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Support Email
                </label>
                <input
                  type="email"
                  value={branding.supportEmail}
                  onChange={(e) => setBranding({ ...branding, supportEmail: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Support Phone (India)
                </label>
                <input
                  type="text"
                  value={branding.supportPhone}
                  onChange={(e) => setBranding({ ...branding, supportPhone: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  required
                />
              </div>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Default Currency Symbol
                </label>
                <input
                  type="text"
                  value={branding.currencySymbol}
                  onChange={(e) => setBranding({ ...branding, currencySymbol: e.target.value })}
                  className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                  Brand Accent Hex Color
                </label>
                <div className="flex gap-2 items-center">
                  <input
                    type="color"
                    value={branding.primaryColor}
                    onChange={(e) => setBranding({ ...branding, primaryColor: e.target.value })}
                    className="w-10 h-10 rounded-lg border border-slate-200 cursor-pointer"
                  />
                  <input
                    type="text"
                    value={branding.primaryColor}
                    onChange={(e) => setBranding({ ...branding, primaryColor: e.target.value })}
                    className="flex-1 bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                    required
                  />
                </div>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1">
                Copyright Footer Statement
              </label>
              <textarea
                rows={2}
                value={branding.footerText}
                onChange={(e) => setBranding({ ...branding, footerText: e.target.value })}
                className="w-full bg-white border border-slate-200 rounded-xl px-4 py-2.5 text-sm text-slate-900 focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500"
                required
              />
            </div>

            <button
              type="submit"
              disabled={loading}
              className="bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-bold text-sm px-6 py-2.5 rounded-xl shadow transition"
            >
              {loading ? 'Saving Branding...' : 'Save & Publish Branding'}
            </button>
          </form>
        </div>

        {/* Live Preview Card */}
        <div className="bg-white border border-slate-200 rounded-2xl p-6 shadow-sm space-y-4">
          <h2 className="text-sm font-bold text-slate-900 uppercase tracking-wider border-b border-slate-100 pb-3">
            Sidebar Header Live Preview
          </h2>

          <div className="bg-slate-900 rounded-2xl p-4 text-white space-y-4">
            <div className="flex items-center gap-3">
              <img
                src={branding.logoUrl}
                alt="Logo"
                className="w-10 h-10 rounded-xl object-cover border border-slate-700"
                onError={(e) => {
                  (e.target as HTMLImageElement).src =
                    'https://via.placeholder.com/40?text=Logo';
                }}
              />
              <div>
                <div className="font-extrabold text-sm text-slate-100 leading-tight">{branding.appName}</div>
                <div className="text-[10px] text-indigo-400 font-semibold uppercase tracking-widest">
                  SuperAdmin Control Platform
                </div>
              </div>
            </div>
            <div className="border-t border-slate-800 pt-3 text-[11px] text-slate-400 space-y-1">
              <div>
                <span className="text-slate-500">Contact:</span> {branding.supportEmail}
              </div>
              <div>
                <span className="text-slate-500">Helpline:</span> {branding.supportPhone}
              </div>
              <div>
                <span className="text-slate-500">Currency:</span> {branding.currencySymbol} (INR)
              </div>
            </div>
          </div>

          <div className="bg-slate-100 rounded-xl p-3 text-center text-[11px] font-medium text-slate-600">
            {branding.footerText}
          </div>
        </div>
      </div>
    </div>
  );
};
