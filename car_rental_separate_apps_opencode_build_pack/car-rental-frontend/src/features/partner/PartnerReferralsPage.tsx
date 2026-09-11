import React, { useState } from 'react';
import { usePartnerPromoCode } from '@/features/partner/usePartnerPromoCode';

export const PartnerReferralsPage: React.FC = () => {
  const [copied, setCopied] = useState(false);
  // Phase 5 harden: promo code fetched from API, never hardcoded.
  const partnerCode = usePartnerPromoCode() ?? '—';

  const handleCopy = () => {
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  return (
    <div className="p-6 bg-slate-50 min-h-screen space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>🔗</span> Partner Referral Link & Promo Generator
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Share your unique partner referral URL or promo code with car rental operators to earn 10% monthly recurring commissions.
        </p>
      </div>

      {/* Referral Tools Card */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Your Unique Referral Link</h2>
          <p className="text-sm text-slate-600">When rental operators sign up using this link, they are automatically linked to your partner commission engine account.</p>
          <div className="p-3 bg-slate-50 rounded-lg border border-slate-300 font-mono text-sm text-blue-700 flex justify-between items-center gap-2">
            <span className="truncate">https://vedasynk.com/onboarding?ref={partnerCode}</span>
            <button
              onClick={handleCopy}
              className="px-3 py-1.5 bg-blue-600 text-white rounded text-xs font-semibold hover:bg-blue-700 transition-all whitespace-nowrap"
            >
              {copied ? 'Copied! ✓' : 'Copy Link 📋'}
            </button>
          </div>
        </div>

        <div className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm space-y-4">
          <h2 className="text-lg font-bold text-slate-900">Partner Promo Code</h2>
          <p className="text-sm text-slate-600">Give your clients ₹500 off on their first month SaaS subscription bill.</p>
          <div className="p-3 bg-emerald-50 rounded-lg border border-emerald-300 font-mono text-lg font-bold text-emerald-800 text-center">
            PROMO CODE: {partnerCode}
          </div>
        </div>
      </div>
    </div>
  );
};
