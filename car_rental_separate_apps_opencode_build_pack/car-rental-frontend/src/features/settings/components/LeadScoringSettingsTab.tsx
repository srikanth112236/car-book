import React from 'react';
import { Flame, Zap, Snowflake, RotateCcw, Info, Sliders, CheckCircle2 } from 'lucide-react';
import { Button } from '@/shared/components/ui/Button';

export interface LeadScoringConfig {
  priorityUrgent: number;
  priorityHigh: number;
  priorityMedium: number;
  priorityLow: number;

  valueTierHighMin: number;
  valueTierHighPoints: number;
  valueTierMidMin: number;
  valueTierMidPoints: number;
  valueTierBasePoints: number;

  hasEmailPoints: number;
  hasTripLocationsPoints: number;
  hasTravelDatePoints: number;
  hasVehicleCategoryPoints: number;
  hasPassengersPoints: number;

  statusQualifiedPoints: number;
  statusQuoteSentPoints: number;
  statusContactedPoints: number;
  statusNewPoints: number;

  hotThreshold: number;
  warmThreshold: number;
}

export const DEFAULT_LEAD_SCORING_CONFIG: LeadScoringConfig = {
  priorityUrgent: 25,
  priorityHigh: 18,
  priorityMedium: 10,
  priorityLow: 5,

  valueTierHighMin: 10000,
  valueTierHighPoints: 25,
  valueTierMidMin: 3000,
  valueTierMidPoints: 15,
  valueTierBasePoints: 8,

  hasEmailPoints: 10,
  hasTripLocationsPoints: 15,
  hasTravelDatePoints: 12,
  hasVehicleCategoryPoints: 8,
  hasPassengersPoints: 5,

  statusQualifiedPoints: 15,
  statusQuoteSentPoints: 20,
  statusContactedPoints: 10,
  statusNewPoints: 5,

  hotThreshold: 75,
  warmThreshold: 45,
};

interface LeadScoringSettingsTabProps {
  config: LeadScoringConfig;
  onChange: (patch: Partial<LeadScoringConfig>) => void;
  onReset: () => void;
}

export function LeadScoringSettingsTab({
  config,
  onChange,
  onReset,
}: LeadScoringSettingsTabProps) {
  const update = (key: keyof LeadScoringConfig, val: string | number) => {
    const num = Math.max(0, parseInt(String(val), 10) || 0);
    onChange({ [key]: num });
  };

  return (
    <div className="space-y-6">
      {/* Informational Banner */}
      <div className="flex items-start gap-3 p-4 bg-gradient-to-r from-blue-50 to-indigo-50 border border-blue-200 rounded-xl">
        <Sliders className="w-5 h-5 text-indigo-600 shrink-0 mt-0.5" />
        <div className="text-sm">
          <h4 className="font-bold text-indigo-950">Dynamic Lead Scoring Calibration</h4>
          <p className="text-indigo-800 text-xs mt-0.5">
            Configure how incoming website, WhatsApp, and phone inquiries are scored (0–100).
            Leads reaching or exceeding thresholds are automatically tagged as Hot, Warm, or Cold across the CRM queue.
          </p>
        </div>
      </div>

      {/* Thresholds Preview & Settings */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
        {/* Hot Lead Threshold */}
        <div className="p-4 rounded-xl border border-rose-200 bg-rose-50/70">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1.5 font-bold text-rose-800 text-sm">
              <Flame className="w-4 h-4 text-rose-600" /> Hot Lead Threshold
            </span>
            <span className="px-2 py-0.5 rounded-full bg-rose-600 text-white font-black text-xs">
              ≥ {config.hotThreshold} pts
            </span>
          </div>
          <p className="text-[11px] text-rose-700 mb-3">
            Top conversion probability. Requires immediate sales dispatch.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="50"
              max="95"
              step="5"
              value={config.hotThreshold}
              onChange={(e) => update('hotThreshold', e.target.value)}
              className="w-full accent-rose-600 cursor-pointer"
            />
            <input
              type="number"
              min="50"
              max="95"
              value={config.hotThreshold}
              onChange={(e) => update('hotThreshold', e.target.value)}
              className="w-16 px-2 py-1 text-center font-bold text-xs rounded border border-rose-300 bg-white"
            />
          </div>
        </div>

        {/* Warm Lead Threshold */}
        <div className="p-4 rounded-xl border border-amber-200 bg-amber-50/70">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1.5 font-bold text-amber-800 text-sm">
              <Zap className="w-4 h-4 text-amber-600" /> Warm Lead Threshold
            </span>
            <span className="px-2 py-0.5 rounded-full bg-amber-500 text-white font-black text-xs">
              ≥ {config.warmThreshold} pts
            </span>
          </div>
          <p className="text-[11px] text-amber-700 mb-3">
            Solid engagement and viable itinerary. Actively in follow-up pipeline.
          </p>
          <div className="flex items-center gap-2">
            <input
              type="range"
              min="20"
              max="65"
              step="5"
              value={config.warmThreshold}
              onChange={(e) => update('warmThreshold', e.target.value)}
              className="w-full accent-amber-500 cursor-pointer"
            />
            <input
              type="number"
              min="20"
              max="65"
              value={config.warmThreshold}
              onChange={(e) => update('warmThreshold', e.target.value)}
              className="w-16 px-2 py-1 text-center font-bold text-xs rounded border border-amber-300 bg-white"
            />
          </div>
        </div>

        {/* Cold Lead Threshold */}
        <div className="p-4 rounded-xl border border-sky-200 bg-sky-50/70">
          <div className="flex items-center justify-between mb-2">
            <span className="flex items-center gap-1.5 font-bold text-sky-800 text-sm">
              <Snowflake className="w-4 h-4 text-sky-600" /> Cold Inquiries
            </span>
            <span className="px-2 py-0.5 rounded-full bg-sky-600 text-white font-black text-xs">
              &lt; {config.warmThreshold} pts
            </span>
          </div>
          <p className="text-[11px] text-sky-700 mb-3">
            Exploratory or incomplete data. Nurture via automated email/SMS.
          </p>
          <div className="text-xs text-sky-800 font-medium pt-2">
            ✓ Automatically categorized when score is under {config.warmThreshold} pts
          </div>
        </div>
      </div>

      {/* Grid of Scoring Rules */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
        {/* Priority Weights */}
        <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm space-y-3">
          <h4 className="font-bold text-sm text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
            <span>🎯</span> Priority Level Points
          </h4>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-600 font-medium block mb-1">Urgent Priority (+pts)</label>
              <input
                type="number"
                value={config.priorityUrgent}
                onChange={(e) => update('priorityUrgent', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">High Priority (+pts)</label>
              <input
                type="number"
                value={config.priorityHigh}
                onChange={(e) => update('priorityHigh', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Medium Priority (+pts)</label>
              <input
                type="number"
                value={config.priorityMedium}
                onChange={(e) => update('priorityMedium', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Low Priority (+pts)</label>
              <input
                type="number"
                value={config.priorityLow}
                onChange={(e) => update('priorityLow', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
          </div>
        </div>

        {/* Budget / Estimated Value Weights */}
        <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm space-y-3">
          <h4 className="font-bold text-sm text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
            <span>💰</span> Budget / Estimated Value Points
          </h4>
          <div className="space-y-2.5 text-xs">
            <div className="flex items-center gap-2">
              <span className="w-40 text-slate-600 font-medium truncate">High Value Tier Min (₹):</span>
              <input
                type="number"
                value={config.valueTierHighMin}
                onChange={(e) => update('valueTierHighMin', e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
              <span className="text-slate-500 font-medium">Points:</span>
              <input
                type="number"
                value={config.valueTierHighPoints}
                onChange={(e) => update('valueTierHighPoints', e.target.value)}
                className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-bold"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-40 text-slate-600 font-medium truncate">Mid Value Tier Min (₹):</span>
              <input
                type="number"
                value={config.valueTierMidMin}
                onChange={(e) => update('valueTierMidMin', e.target.value)}
                className="w-28 px-2.5 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
              <span className="text-slate-500 font-medium">Points:</span>
              <input
                type="number"
                value={config.valueTierMidPoints}
                onChange={(e) => update('valueTierMidPoints', e.target.value)}
                className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-bold"
              />
            </div>
            <div className="flex items-center gap-2">
              <span className="w-40 text-slate-600 font-medium truncate">Base Deal Value Points:</span>
              <div className="w-28 text-slate-400 italic text-[11px]">Any valid value</div>
              <span className="text-slate-500 font-medium">Points:</span>
              <input
                type="number"
                value={config.valueTierBasePoints}
                onChange={(e) => update('valueTierBasePoints', e.target.value)}
                className="w-16 px-2 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-bold"
              />
            </div>
          </div>
        </div>

        {/* Completeness Weights */}
        <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm space-y-3">
          <h4 className="font-bold text-sm text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
            <span>📋</span> Inquiry Completeness Points
          </h4>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-600 font-medium block mb-1">Pickup & Drop Locations</label>
              <input
                type="number"
                value={config.hasTripLocationsPoints}
                onChange={(e) => update('hasTripLocationsPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Specific Travel Date & Time</label>
              <input
                type="number"
                value={config.hasTravelDatePoints}
                onChange={(e) => update('hasTravelDatePoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Verified Email Provided</label>
              <input
                type="number"
                value={config.hasEmailPoints}
                onChange={(e) => update('hasEmailPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Vehicle Category & Pax</label>
              <input
                type="number"
                value={config.hasVehicleCategoryPoints}
                onChange={(e) => update('hasVehicleCategoryPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
          </div>
        </div>

        {/* Status & Sales Engagement */}
        <div className="p-4 rounded-xl border border-slate-200 bg-white shadow-sm space-y-3">
          <h4 className="font-bold text-sm text-slate-900 border-b border-slate-100 pb-2 flex items-center gap-2">
            <span>🚀</span> Pipeline Stage Engagement Points
          </h4>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-600 font-medium block mb-1">Quote Sent / Negotiation</label>
              <input
                type="number"
                value={config.statusQuoteSentPoints}
                onChange={(e) => update('statusQuoteSentPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Qualified Stage</label>
              <input
                type="number"
                value={config.statusQualifiedPoints}
                onChange={(e) => update('statusQualifiedPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">Contacted Stage</label>
              <input
                type="number"
                value={config.statusContactedPoints}
                onChange={(e) => update('statusContactedPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
            <div>
              <label className="text-slate-600 font-medium block mb-1">New Inbound Stage</label>
              <input
                type="number"
                value={config.statusNewPoints}
                onChange={(e) => update('statusNewPoints', e.target.value)}
                className="w-full px-3 py-1.5 rounded-lg border border-slate-200 text-slate-800 font-semibold"
              />
            </div>
          </div>
        </div>
      </div>

      {/* Action Footer */}
      <div className="flex justify-between items-center pt-2">
        <Button
          variant="secondary"
          size="sm"
          onClick={onReset}
          className="flex items-center gap-1.5 text-xs text-slate-600"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Recommended Defaults
        </Button>
        <div className="flex items-center gap-1.5 text-xs text-emerald-700 font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-600" />
          Scores normalize dynamically up to 100 points
        </div>
      </div>
    </div>
  );
}
