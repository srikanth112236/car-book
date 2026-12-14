import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Icon } from '@/shared/components/ui/Icon';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useTrialConfig } from './useTrialConfig';

interface OnboardingWizardModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const ONBOARDING_ASSET_CLASSES = [
  ['car', 'Cars / SUVs'],
  ['bike', 'Bikes / Scooters'],
  ['threeWheeler', 'Autos'],
  ['tempo', 'Tempo / Traveller'],
  ['bus', 'Buses / Coaches'],
  ['truck', 'Trucks'],
  ['trailer', 'Trailers'],
  ['jcb', 'JCB / Excavators'],
  ['crane', 'Cranes'],
  ['equipment', 'Other equipment'],
] as const;

export function OnboardingWizardModal({ isOpen, onClose }: OnboardingWizardModalProps) {
  const trialConfig = useTrialConfig();
  const [step, setStep] = useState(1);
  const [loading, setLoading] = useState(false);
  const navigate = useNavigate();

  // Primary Default Location Form State
  const [branchName, setBranchName] = useState('Hyderabad Hitec City Hub');
  const [branchCode, setBranchCode] = useState('HYD-01');
  const [branchCity, setBranchCity] = useState('Hyderabad');
  const [branchAddress, setBranchAddress] = useState('Hitec City Phase II Main Rd');
  const [branchPhone, setBranchPhone] = useState('+91 98765 43210');
  const [enabledAssetClasses, setEnabledAssetClasses] = useState<string[]>(['car']);

  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const user = useAuthStore((s) => s.user);

  const isSuperAdmin = Boolean(user?.isPlatformSuperAdmin || user?.role === 'SUPERADMIN');
  const isRestrictedStaff = user?.role === 'STAFF' || (user?.allBranches === false && user?.role !== 'TENANT_ADMIN');

  useEffect(() => {
    if (!isOpen) return;
    void api<{ step?: number }>('/saas/onboarding')
      .then((state) => {
        if (state?.step) setStep(Math.min(5, Math.max(1, Number(state.step) || 1)));
      })
      .catch(() => {
        /* keep default step */
      });
  }, [isOpen]);

  if (!isOpen || isSuperAdmin || isRestrictedStaff) return null;

  const handleNextOrFinish = async () => {
    if (step < 5) {
      const next = step + 1;
      void api('/saas/onboarding', { method: 'PATCH', body: { step: next } }).catch(() => {
        /* progress persistence is best-effort */
      });
      setStep(next);
      return;
    }

    // Step 5 -> Finalize Onboarding & Save Default Primary Branch
    await handleFinalizeOnboarding();
  };

  const handleFinalizeOnboarding = async () => {
    try {
      if (enabledAssetClasses.length === 0) {
        setErrorMsg('Select at least one vehicle class.');
        return;
      }
      setLoading(true);
      setErrorMsg(null);

      // Mark Onboarding Complete in Backend with Default Primary Branch Details
      await api('/saas/onboarding-complete', {
        method: 'POST',
        body: {
          defaultBranch: {
            name: branchName || 'Hyderabad Main Hub',
            code: branchCode || 'HYD-01',
            city: branchCity || 'Hyderabad',
            address: branchAddress,
            phone: branchPhone,
          },
          enabledAssetClasses,
        },
      });

      onClose();
      navigate('/admin/saas-billing');
    } catch (err: any) {
      setErrorMsg(err?.message || 'Failed to complete setup. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-3 md:p-4 backdrop-blur-md animate-fadeIn">
      <div className="relative w-full max-w-2xl max-h-[90vh] md:max-h-[85vh] flex flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white text-slate-900 shadow-2xl">
        
        {/* Fixed Top Header (Clean Compact Theme) */}
        <div className="shrink-0 bg-slate-50 p-4 md:p-5 text-slate-900 border-b border-slate-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2.5">
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-indigo-100 text-indigo-700 border border-indigo-200 shadow-xs">
                <span className="text-lg">🚀</span>
              </div>
              <div>
                <h2 className="text-base font-black tracking-tight text-slate-900">First-Time Operational & Hub Onboarding Setup</h2>
                <p className="text-[11px] text-slate-500 font-medium">
                  Step {step} of 5 • {step === 1 ? 'Primary Location Setup' : step === 2 ? 'Lead & Booking Workflow' : step === 3 ? 'Fleet & Inspection' : step === 4 ? 'Chauffeur & Finance' : `${trialConfig.trialDurationDays}-Day Free Trial Activation`}
                </p>
              </div>
            </div>
            <button
              onClick={onClose}
              className="rounded-xl bg-slate-200/80 p-1.5 text-slate-500 hover:bg-slate-300 hover:text-slate-900 transition-colors"
            >
              <Icon name="x" className="h-4 w-4" />
            </button>
          </div>

          {/* 5-Slide Progress Indicators */}
          <div className="mt-3.5 flex items-center gap-1.5">
            {[1, 2, 3, 4, 5].map((s) => (
              <div
                key={s}
                className={`h-1.5 flex-1 rounded-full transition-all duration-300 ${
                  s <= step ? 'bg-indigo-600 shadow-xs' : 'bg-slate-200'
                }`}
              />
            ))}
          </div>
        </div>

        {/* Scrollable Body Content */}
        <div className="flex-1 overflow-y-auto p-4 md:p-5 space-y-4">
          {errorMsg && (
            <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold">
              ❌ {errorMsg}
            </div>
          )}

          {/* SLIDE 1 OF 5: Primary Location Setup + 4 Feature Boxes */}
          {step === 1 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-2.5">
                <span className="text-2xl">📍</span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Step 1: Set Up Primary Location Hub & Platform Foundation</h3>
                  <p className="text-[11px] text-slate-500">Configure your initial operational hub and review core multi-branch architecture.</p>
                </div>
              </div>

              {/* Compact Form Controls */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 text-xs bg-slate-50 p-3 rounded-xl border border-slate-200">
                <div className="sm:col-span-2">
                  <label className="block text-slate-700 font-bold mb-0.5 text-[11px]">Primary Hub / Branch Name *</label>
                  <input
                    type="text"
                    value={branchName}
                    onChange={(e) => setBranchName(e.target.value)}
                    placeholder="e.g. Hyderabad Hitec City Hub"
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-0.5 text-[11px]">Branch Code</label>
                  <input
                    type="text"
                    value={branchCode}
                    onChange={(e) => setBranchCode(e.target.value)}
                    placeholder="e.g. HYD-01"
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none font-mono"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-0.5 text-[11px]">Operating City *</label>
                  <input
                    type="text"
                    value={branchCity}
                    onChange={(e) => setBranchCity(e.target.value)}
                    placeholder="e.g. Hyderabad"
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-0.5 text-[11px]">Contact Phone</label>
                  <input
                    type="text"
                    value={branchPhone}
                    onChange={(e) => setBranchPhone(e.target.value)}
                    placeholder="e.g. +91 98765 43210"
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  />
                </div>

                <div>
                  <label className="block text-slate-700 font-bold mb-0.5 text-[11px]">Street Address</label>
                  <input
                    type="text"
                    value={branchAddress}
                    onChange={(e) => setBranchAddress(e.target.value)}
                    placeholder="e.g. Hitec City Phase II Main Rd"
                    className="w-full rounded-lg bg-white border border-slate-300 px-3 py-1.5 text-xs text-slate-900 focus:ring-2 focus:ring-indigo-500 focus:border-indigo-500 outline-none"
                  />
                </div>
              </div>

              {/* 4 Feature Boxes Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 bg-indigo-50/50 border border-indigo-200 rounded-xl space-y-0.5">
                  <div className="font-extrabold text-indigo-900 flex items-center gap-1.5 text-[11px]">
                    <span>📍</span> Primary Default Hub
                  </div>
                  <p className="text-slate-600 text-[10.5px] leading-relaxed">
                    Permanent base location for vehicle inventory dispatch, driver duty allocation, and booking handovers.
                  </p>
                </div>

                <div className="p-3 bg-emerald-50/50 border border-emerald-200 rounded-xl space-y-0.5">
                  <div className="font-extrabold text-emerald-900 flex items-center gap-1.5 text-[11px]">
                    <span>🏢</span> Multi-Location Capacity
                  </div>
                  <p className="text-slate-600 text-[10.5px] leading-relaxed">
                    Expand fleet coverage up to 5, 10, or unlimited city hubs seamlessly under your SaaS plan.
                  </p>
                </div>

                <div className="p-3 bg-amber-50/50 border border-amber-200 rounded-xl space-y-0.5">
                  <div className="font-extrabold text-amber-900 flex items-center gap-1.5 text-[11px]">
                    <span>🔐</span> Enterprise Role RBAC
                  </div>
                  <p className="text-slate-600 text-[10.5px] leading-relaxed">
                    Assign specific role permissions for branch managers, fleet supervisors, and dispatch staff.
                  </p>
                </div>

                <div className="p-3 bg-purple-50/50 border border-purple-200 rounded-xl space-y-0.5">
                  <div className="font-extrabold text-purple-900 flex items-center gap-1.5 text-[11px]">
                    <span>🌐</span> 1-Click Hub Switcher
                  </div>
                  <p className="text-slate-600 text-[10.5px] leading-relaxed">
                    Switch operational view instantly between operating cities with isolated fleet and booking views.
                  </p>
                </div>
              </div>
            </div>
          )}

          {/* SLIDE 2 OF 5: Lead to Booking & Quote Workflow (4 Boxes) */}
          {step === 2 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-2.5">
                <span className="text-2xl">📋</span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Step 2: Customer CRM Pipeline, Digital Quotes & Reservation Engine</h3>
                  <p className="text-[11px] text-slate-500">Streamline customer acquisition, instant quotes, and conflict-free booking dispatch.</p>
                </div>
              </div>

              {/* 4 Feature Boxes Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-indigo-700 text-[11.5px]">
                    <Icon name="users" className="h-3.5 w-3.5" /> CRM Lead Pipeline
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Capture inquiries from corporate clients, phone calls, and web forms. Track stage conversions and automated follow-up reminders.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-emerald-700 text-[11.5px]">
                    <Icon name="file-text" className="h-3.5 w-3.5" /> Instant Quotation Engine
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Generate custom 1-click rental price quotes for outstation, daily rental, and corporate subscription packages.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-amber-700 text-[11.5px]">
                    <Icon name="calendar" className="h-3.5 w-3.5" /> Smart Reservation Matrix
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Real-time vehicle scheduling matrix to prevent double-booking and optimize fleet utilization rates.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-purple-700 text-[11.5px]">
                    <Icon name="check-circle" className="h-3.5 w-3.5" /> Digital E-Sign Agreements
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Automated PDF rental contracts generated with legal e-signatures, driving license upload, and security deposit tracking.
                  </p>
                </div>
              </div>

              <div className="p-3 bg-indigo-50 border border-indigo-200 rounded-xl text-[11px] text-indigo-900 flex items-center gap-2 font-medium">
                <span>💡</span> Digital Rental Contracts generate legally valid PDF agreements with instant WhatsApp / SMS delivery.
              </div>
            </div>
          )}

          {/* SLIDE 3 OF 5: Fleet Inspection, Telematics & Maintenance (4 Boxes) */}
          {step === 3 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-2.5">
                <span className="text-2xl">🔍</span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Step 3: Live Fleet Telemetry, Mobile Inspection & Maintenance</h3>
                  <p className="text-[11px] text-slate-500">Automated vehicle handovers, mobile inspection checklists, and fleet health streams.</p>
                </div>
              </div>

              {/* 4 Feature Boxes Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-indigo-700 text-[11.5px]">
                    <Icon name="car" className="h-3.5 w-3.5" /> Fleet Inventory Hub
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Real-time status tracking across available, assigned, outstation, or under-maintenance luxury sedans, SUVs, and EVs.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-emerald-700 text-[11.5px]">
                    <Icon name="check-square" className="h-3.5 w-3.5" /> Mobile Inspection Checklists
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Record odometer readings, fuel percentage, and photo scratch logs during vehicle pickup & return handovers.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-amber-700 text-[11.5px]">
                    <Icon name="activity" className="h-3.5 w-3.5" /> GPS & OBD-II Telematics
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Live vehicle location streaming, overspeeding alerts, NHAI FASTag toll auto-deductions, and engine diagnostics.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-purple-700 text-[11.5px]">
                    <Icon name="tool" className="h-3.5 w-3.5" /> Preventive Maintenance Logs
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Service interval alerts, repair cost tracking, tire replacement schedules, and vehicle expense records.
                  </p>
                </div>
              </div>

              <div className="rounded-xl border border-indigo-200 bg-indigo-50/60 p-3.5 space-y-2">
                <div>
                  <div className="text-xs font-extrabold text-indigo-900">Which vehicles do you run?</div>
                  <p className="text-[10.5px] text-indigo-700">
                    Only the selected classes will appear in fleet, booking, compliance and inspection screens. You can change this later in Company Settings.
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  {ONBOARDING_ASSET_CLASSES.map(([code, label]) => {
                    const checked = enabledAssetClasses.includes(code);
                    return (
                      <button
                        key={code}
                        type="button"
                        onClick={() =>
                          setEnabledAssetClasses((current) =>
                            checked ? current.filter((item) => item !== code) : [...current, code],
                          )
                        }
                        className={
                          checked
                            ? 'rounded-full bg-indigo-600 px-3 py-1 text-[11px] font-bold text-white'
                            : 'rounded-full border border-indigo-200 bg-white px-3 py-1 text-[11px] font-semibold text-indigo-700'
                        }
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                {enabledAssetClasses.length === 0 && (
                  <p className="text-[10.5px] font-semibold text-rose-600">Select at least one vehicle class.</p>
                )}
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-[11px] text-emerald-900 flex items-center gap-2 font-medium">
                <span>⚡</span> Real-time telemetry sync tracks trip progress and vehicle health automatically without manual intervention.
              </div>
            </div>
          )}

          {/* SLIDE 4 OF 5: Chauffeur Duty, Financial Auditing & P&L (4 Boxes) */}
          {step === 4 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-2.5">
                <span className="text-2xl">👨‍✈️</span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Step 4: Chauffeur Duty Rostering, Financial Audits & Vehicle P&L</h3>
                  <p className="text-[11px] text-slate-500">Driver trip allowances, automated GST invoicing, and vehicle profit metrics.</p>
                </div>
              </div>

              {/* 4 Feature Boxes Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-indigo-700 text-[11.5px]">
                    <Icon name="user-check" className="h-3.5 w-3.5" /> Chauffeur Duty Rostering
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Assign verified chauffeurs to outstation trips and corporate pickups. Track driver trip allowances and daily duty logs.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-emerald-700 text-[11.5px]">
                    <Icon name="dollar-sign" className="h-3.5 w-3.5" /> Vehicle Level P&L Tracker
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Monitor gross revenue vs incurred expenses (fuel, maintenance, FASTag, driver salary, insurance) per vehicle.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-amber-700 text-[11.5px]">
                    <Icon name="credit-card" className="h-3.5 w-3.5" /> GST Invoicing & Ledgers
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Automated GST-compliant invoices, Razorpay payment gateway links, refund processing, and customer ledgers.
                  </p>
                </div>

                <div className="p-3.5 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="flex items-center gap-1.5 font-extrabold text-purple-700 text-[11.5px]">
                    <Icon name="trending-up" className="h-3.5 w-3.5" /> Executive Analytics Hub
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Real-time yield metrics, fleet utilization rates, MRR growth trends, and multi-branch financial performance graphs.
                  </p>
                </div>
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-[11px] text-amber-900 flex items-center gap-2 font-medium">
                <span>📊</span> Consolidated Financial Dashboard allows executive branch switching and live net profitability auditing.
              </div>
            </div>
          )}

          {/* SLIDE 5 OF 5: 7-Day Free Trial & Operational Workspace Activation (4 Benefit Boxes) */}
          {step === 5 && (
            <div className="space-y-4 animate-fadeIn">
              <div className="flex items-start gap-2.5 border-b border-slate-100 pb-2.5">
                <span className="text-2xl">🎁</span>
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">Step 5: Activate Your {trialConfig.trialDurationDays}-Day Restriction-Free Free Trial</h3>
                  <p className="text-[11px] text-slate-500">Finalize company setup and launch your fully unlocked operational workspace.</p>
                </div>
              </div>

              {/* Selected Primary Hub Badge */}
              <div className="p-3.5 bg-slate-900 text-white rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs shadow-sm">
                <div>
                  <div className="font-extrabold text-indigo-300 uppercase tracking-wider text-[10px]">📍 Configured Primary Location Hub</div>
                  <div className="text-sm font-black text-white mt-0.5">{branchName} ({branchCity})</div>
                  <div className="text-[10.5px] text-slate-300 font-mono mt-0.5">Code: {branchCode} • Phone: {branchPhone}</div>
                </div>
                <div className="bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 px-2.5 py-1 rounded-lg font-bold self-start sm:self-center font-mono text-[11px]">
                  ✓ Setup Ready
                </div>
              </div>

              {/* 4 Benefit Boxes Grid */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 text-xs">
                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-emerald-300 transition">
                  <div className="font-extrabold text-emerald-900 flex items-center gap-1.5 text-[11px]">
                    <span>⚡</span> Zero Initial Restriction
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Access all 20+ modules immediately including CRM, Fleet, Telematics, Contracts, and Finance.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-indigo-300 transition">
                  <div className="font-extrabold text-indigo-900 flex items-center gap-1.5 text-[11px]">
                    <span>🔄</span> Automated Billing Engine
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Monthly SaaS calculations run 1st-30th/31st with automated partner commission auto-sweeps.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-purple-300 transition">
                  <div className="font-extrabold text-purple-900 flex items-center gap-1.5 text-[11px]">
                    <span>🛡️</span> 24/7 SLA Support Desk
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Dedicated account manager, ticket resolution desk, and Govt DLT SMS / WhatsApp integration.
                  </p>
                </div>

                <div className="p-3 bg-slate-50 border border-slate-200 rounded-xl space-y-1 hover:border-amber-300 transition">
                  <div className="font-extrabold text-amber-900 flex items-center gap-1.5 text-[11px]">
                    <span>🎁</span> Flexible Subscription Plans
                  </div>
                  <p className="text-slate-600 leading-relaxed text-[10.5px]">
                    Choose a plan that fits your fleet. You can change or cancel it at any time without lock-in.
                  </p>
                </div>
              </div>

              <div className="p-3 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-center space-y-0.5">
                <div className="text-xs font-black text-emerald-900 uppercase tracking-wider">🎉 Setup Finalized & Ready for Launch</div>
                <div className="text-[10.5px] text-emerald-800">
                  Click below to save your setup in MongoDB and launch your {trialConfig.trialDurationDays}-Day Restriction-Free Free Trial workspace.
                </div>
              </div>
            </div>
          )}
        </div>

        {/* Fixed Footer Controls */}
        <div className="shrink-0 bg-slate-50/90 p-3.5 md:p-4 border-t border-slate-200 flex items-center justify-between">
          {step > 1 ? (
            <button
              type="button"
              onClick={() => setStep((s) => s - 1)}
              className="rounded-xl border border-slate-300 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-100 transition-colors"
            >
              ← Previous Step
            </button>
          ) : (
            <span />
          )}

          <button
            type="button"
            disabled={loading}
            onClick={handleNextOrFinish}
            className="flex items-center gap-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 px-5 py-2.5 text-xs font-black text-white shadow-md hover:scale-105 active:scale-95 transition-all disabled:opacity-50"
          >
            {loading
              ? 'Saving Setup...'
              : step < 5
              ? 'Next Step →'
              : `🚀 Save Setup & Start ${trialConfig.trialDurationDays}-Day Free Trial →`}
          </button>
        </div>
      </div>
    </div>
  );
}
