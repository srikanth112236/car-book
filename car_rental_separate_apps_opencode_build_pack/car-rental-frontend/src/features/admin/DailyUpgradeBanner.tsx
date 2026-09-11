import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/shared/components/ui/Icon';

interface FeatureHighlight {
  id: string;
  icon: string;
  badge: string;
  title: string;
  description: string;
  gradient: string;
  accentColor: string;
}

const FEATURE_CAROUSEL: FeatureHighlight[] = [
  {
    id: 'ai-route',
    icon: '⚡',
    badge: 'AI FEATURE HIGHLIGHT',
    title: 'Automated AI Fleet Route & Dispatch Optimizer',
    description: 'Reduce fuel overhead by up to 28% and improve driver turnaround times with automated GPS dispatch & Intelligent Chauffeur Duty Rostering.',
    gradient: 'from-purple-950 via-indigo-950 to-slate-950 border-purple-500/30',
    accentColor: 'text-purple-400 bg-purple-500/10 border-purple-500/30',
  },
  {
    id: 'multi-hub',
    icon: '🌐',
    badge: 'ENTERPRISE HUB SYNC',
    title: 'Multi-City & Multi-Branch Hub Operations',
    description: 'Manage fleet inventory, branch-level revenue, and location quotas seamlessly across Hyderabad, Bengaluru, and Mumbai hubs.',
    gradient: 'from-blue-950 via-slate-900 to-indigo-950 border-blue-500/30',
    accentColor: 'text-blue-400 bg-blue-500/10 border-blue-500/30',
  },
  {
    id: 'caas-roster',
    icon: '🚘',
    badge: 'CaaS & CHAUFFEUR ENGINE',
    title: 'Car-as-a-Service & Chauffeur Duty Management',
    description: 'Deploy premium luxury vehicles with verified chauffeurs, digital handover inspection checklists, and automated trip allowance tracking.',
    gradient: 'from-emerald-950 via-slate-900 to-teal-950 border-emerald-500/30',
    accentColor: 'text-emerald-400 bg-emerald-500/10 border-emerald-500/30',
  },
  {
    id: 'ledger-billing',
    icon: '📊',
    badge: 'FINANCIAL LEDGERS',
    title: 'Automated Financial Ledgers & Razorpay Auto-Invoicing',
    description: 'Generate instant GST tax invoices, track security deposit refunds, and automate subscription renewals with Razorpay integration.',
    gradient: 'from-amber-950 via-slate-900 to-orange-950 border-amber-500/30',
    accentColor: 'text-amber-400 bg-amber-500/10 border-amber-500/30',
  },
];

export function DailyUpgradeBanner() {
  const navigate = useNavigate();
  const [index, setIndex] = useState(0);

  useEffect(() => {
    // Select feature based on time of day (rotates twice daily) or session
    const hour = new Date().getHours();
    const cycle = Math.floor(hour / 6) % FEATURE_CAROUSEL.length;
    setIndex(cycle);
  }, []);

  const feature = FEATURE_CAROUSEL[index];

  return (
    <div className={`relative overflow-hidden rounded-3xl border bg-gradient-to-r ${feature.gradient} p-5 md:p-6 shadow-xl`}>
      <div className="flex flex-col md:flex-row items-start md:items-center justify-between gap-4">
        <div className="flex items-start gap-4">
          <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-white/10 text-2xl backdrop-blur-xs border border-white/10 shadow-inner">
            {feature.icon}
          </div>
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <span className={`text-[10px] font-black tracking-wider uppercase px-2.5 py-0.5 rounded-full border ${feature.accentColor}`}>
                {feature.badge}
              </span>
              <span className="text-[11px] text-slate-400">Daily Feature Spotlight</span>
            </div>
            <h3 className="text-sm md:text-base font-black text-white">{feature.title}</h3>
            <p className="text-xs text-slate-300 max-w-2xl">{feature.description}</p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0 self-end md:self-center">
          <button
            type="button"
            onClick={() => setIndex((i) => (i + 1) % FEATURE_CAROUSEL.length)}
            aria-label="Next Feature Spotlight"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-700 bg-slate-800/80 text-slate-300 hover:bg-slate-700 hover:text-white transition-colors"
          >
            <Icon name="chevron-right" className="h-4 w-4" />
          </button>
          <button
            type="button"
            onClick={() => navigate('/admin/saas-billing')}
            className="flex items-center gap-2 rounded-xl bg-gradient-to-r from-purple-600 to-indigo-600 px-4 py-2.5 text-xs font-black text-white shadow-lg shadow-purple-500/20 hover:from-purple-500 hover:to-indigo-500 hover:scale-105 active:scale-95 transition-all"
          >
            Upgrade Subscription →
          </button>
        </div>
      </div>
    </div>
  );
}
