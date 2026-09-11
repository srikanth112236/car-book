import { useState, useEffect } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminBroadcastOffersPage() {
  const toast = useToast();
  const [offers, setOffers] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);

  // Form State
  const [title, setTitle] = useState('');
  const [code, setCode] = useState('');
  const [discountPercent, setDiscountPercent] = useState('20');
  const [targetTier, setTargetTier] = useState('all');
  const [description, setDescription] = useState('');

  const fetchOffers = async () => {
    setLoading(true);
    try {
      const res = await api<any[]>('/superadmin/broadcast-offers');
      setOffers(res);
    } catch (err: any) {
      toast(err?.message || 'Failed to load platform offers', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchOffers();
  }, []);

  const handleBroadcast = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() || !code.trim() || !description.trim()) {
      toast('Please fill in all offer details', 'danger');
      return;
    }
    setSubmitting(true);
    try {
      const res = await api<any>('/superadmin/broadcast-offers', {
        method: 'POST',
        body: {
          title,
          code: code.trim().toUpperCase(),
          discountPercent: parseFloat(discountPercent) || 10,
          targetTier,
          description,
        },
      });
      toast(res?.message || 'Offer broadcasted to all tenant admins successfully!', 'ok');
      setTitle('');
      setCode('');
      setDescription('');
      fetchOffers();
    } catch (err: any) {
      toast(err?.message || 'Broadcast failed', 'danger');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDeleteOffer = async (id: string) => {
    if (!confirm('Are you sure you want to delete this offer?')) return;
    try {
      await api(`/superadmin/broadcast-offers/${id}`, { method: 'DELETE' });
      toast('Offer deleted successfully!', 'ok');
      fetchOffers();
    } catch (err: any) {
      toast(err?.message || 'Failed to delete offer', 'danger');
    }
  };

  return (
    <div className="space-y-6 max-w-6xl mx-auto bg-slate-50 min-h-screen p-6 text-slate-900">
      <PageHeader
        title="Broadcast Offers & Global Tenant Announcements"
        description="Create platform-wide promo discounts. Offers created here instantly sync to the Tenant Admin portal (/admin/platform-offers) and dispatch in-app notification alerts."
      />

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Create / Broadcast Form */}
        <div className="lg:col-span-1 border border-slate-200 bg-white p-6 rounded-2xl shadow-sm space-y-4 h-fit">
          <h2 className="text-base font-bold text-slate-900 border-b border-slate-100 pb-2">➕ Broadcast New Offer</h2>
          <form onSubmit={handleBroadcast} className="space-y-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Offer Title *</label>
              <Input
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. FESTIVE50 - 50% Off Pro Tier"
                required
              />
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Promo Code *</label>
                <Input
                  value={code}
                  onChange={(e) => setCode(e.target.value)}
                  placeholder="FESTIVE50"
                  required
                />
              </div>
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">Discount %</label>
                <Input
                  type="number"
                  value={discountPercent}
                  onChange={(e) => setDiscountPercent(e.target.value)}
                  placeholder="50"
                  required
                />
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Target Plan Tier</label>
              <select
                value={targetTier}
                onChange={(e) => setTargetTier(e.target.value)}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg text-xs focus:ring-2 focus:ring-purple-500 focus:outline-none"
              >
                <option value="all">All SaaS Tiers</option>
                <option value="starter_single">Starter Single-Location</option>
                <option value="pro_multi">Pro Multi-Location</option>
                <option value="enterprise_unlimited">Enterprise Unlimited</option>
              </select>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">Description & Terms *</label>
              <Textarea
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                placeholder="Details of the offer visible to tenant admins..."
                rows={3}
                required
              />
            </div>

            <Button type="submit" loading={submitting} disabled={submitting} className="w-full bg-purple-600 hover:bg-purple-700 text-white font-bold text-xs py-2.5 rounded-xl border-none shadow">
              🚀 Broadcast Offer Now
            </Button>
          </form>
        </div>

        {/* Existing Offers Roster */}
        <div className="lg:col-span-2 space-y-4">
          <div className="p-4 bg-white border border-slate-200 rounded-2xl shadow-sm flex items-center justify-between">
            <h2 className="text-sm font-bold text-slate-900">Active Broadcasted Offers Roster ({offers.length})</h2>
            <span className="text-xs text-slate-500">Live Synced to Tenant Portal</span>
          </div>

          {loading ? (
            <div className="py-12 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">Loading active platform offers...</div>
          ) : offers.length === 0 ? (
            <div className="py-12 text-center text-xs text-slate-400 bg-white rounded-2xl border border-slate-200">No active offers. Broadcast your first offer above!</div>
          ) : (
            <div className="space-y-3">
              {offers.map((offer) => (
                <div key={offer._id || offer.code} className="p-5 bg-white border border-slate-200 rounded-2xl shadow-sm flex flex-col md:flex-row md:items-center justify-between gap-4">
                  <div className="space-y-1 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="text-xs font-mono font-bold bg-purple-100 text-purple-800 px-2 py-0.5 rounded border border-purple-200">
                        {offer.code}
                      </span>
                      <h3 className="font-bold text-slate-900 text-sm">{offer.title}</h3>
                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200">
                        {offer.discountPercent}% OFF
                      </span>
                    </div>
                    <p className="text-xs text-slate-600 leading-relaxed">{offer.description}</p>
                    <div className="text-[11px] text-slate-400 pt-1">
                      Target: <strong className="text-slate-700 capitalize">{offer.targetTier}</strong> • Status: <strong className="text-emerald-600 font-bold uppercase">{offer.status || 'ACTIVE'}</strong>
                    </div>
                  </div>
                  <Button
                    onClick={() => handleDeleteOffer(offer._id)}
                    variant="secondary"
                    className="text-red-600 border-red-200 hover:bg-red-50 text-xs font-bold self-start md:self-center"
                  >
                    Delete Offer 🗑️
                  </Button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
