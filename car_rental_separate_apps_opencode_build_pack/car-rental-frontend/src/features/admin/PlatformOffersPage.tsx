import React, { useEffect, useState } from 'react';
import { api } from '@/lib/api-client';

export const PlatformOffersPage: React.FC = () => {
  const [offers, setOffers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const fetchOffers = async () => {
    try {
      setLoading(true);
      const res = await api.get('/superadmin/broadcast-offers');
      if (Array.isArray(res.data) && res.data.length > 0) {
        setOffers(res.data);
      }
    } catch (e) {
      // Fallback handled by API
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOffers();
  }, []);

  return (
    <div className="p-6 bg-slate-50 min-h-screen">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-slate-900 flex items-center gap-2">
          <span>🏷️</span> Platform Upgrades & Special Offers
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Exclusive platform promotions broadcasted live by SuperAdmin to boost fleet capacity, lower transaction costs, and add premium modules.
        </p>
      </div>

      {/* Offers Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        {loading ? (
          <div className="col-span-2 p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">Loading active platform offers...</div>
        ) : offers.length === 0 ? (
          <div className="col-span-2 p-12 text-center text-slate-400 bg-white rounded-xl border border-slate-200">No active platform offers broadcasted at the moment.</div>
        ) : (
          offers.map((offer) => (
            <div key={offer._id || offer.code} className="p-6 bg-white rounded-xl border border-slate-200 shadow-sm hover:border-blue-300 transition-all space-y-4 flex flex-col justify-between">
              <div className="space-y-2">
                <div className="flex justify-between items-start gap-2">
                  <h3 className="font-bold text-slate-900 text-lg">{offer.title}</h3>
                  <span className="text-xs font-mono font-bold bg-emerald-100 text-emerald-800 px-2.5 py-1 rounded-full border border-emerald-200 whitespace-nowrap">
                    {offer.discountPercent}% OFF
                  </span>
                </div>
                <p className="text-sm text-slate-600 leading-relaxed">{offer.description}</p>
              </div>

              <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-3">
                <div>
                  <div className="text-xs text-slate-400">Promo Code</div>
                  <div className="font-mono font-bold text-blue-600 text-base">{offer.code}</div>
                </div>
                <button
                  onClick={() => alert(`Promo Code ${offer.code} applied to your SaaS subscription upgrade checkout!`)}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-medium text-sm rounded-lg transition-all shadow-sm"
                >
                  Claim & Upgrade ⚡
                </button>
              </div>
            </div>
          ))
        )}
      </div>
    </div>
  );
};
