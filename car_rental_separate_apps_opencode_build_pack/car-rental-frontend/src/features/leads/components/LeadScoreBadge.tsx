import React, { useState } from 'react';
import { Flame, Zap, Snowflake, ChevronRight } from 'lucide-react';

interface LeadScoreBadgeProps {
  score?: number;
  grade?: 'Hot' | 'Warm' | 'Cold' | string;
  breakdown?: Record<string, number>;
  compact?: boolean;
}

export function LeadScoreBadge({
  score = 0,
  grade = 'Cold',
  breakdown,
  compact = false,
}: LeadScoreBadgeProps) {
  const [showTooltip, setShowTooltip] = useState(false);

  // Determine appearance based on grade and score
  const isHot = grade === 'Hot' || score >= 75;
  const isWarm = !isHot && (grade === 'Warm' || score >= 45);

  const config = isHot
    ? {
        label: 'Hot Lead',
        bg: 'bg-rose-50 hover:bg-rose-100/80 border-rose-200 text-rose-700',
        badgeBg: 'bg-rose-500 text-white',
        barBg: 'bg-rose-500',
        icon: Flame,
      }
    : isWarm
    ? {
        label: 'Warm Lead',
        bg: 'bg-amber-50 hover:bg-amber-100/80 border-amber-200 text-amber-700',
        badgeBg: 'bg-amber-500 text-white',
        barBg: 'bg-amber-500',
        icon: Zap,
      }
    : {
        label: 'Cold Lead',
        bg: 'bg-sky-50 hover:bg-sky-100/80 border-sky-200 text-sky-700',
        badgeBg: 'bg-sky-500 text-white',
        barBg: 'bg-sky-500',
        icon: Snowflake,
      };

  const Icon = config.icon;

  if (compact) {
    return (
      <div className="relative inline-block">
        <span
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-xs font-semibold border cursor-help transition-colors ${config.bg}`}
        >
          <Icon className="w-3 h-3 shrink-0" />
          <span>{score}</span>
        </span>
        {showTooltip && breakdown && Object.keys(breakdown).length > 0 && (
          <div className="absolute z-50 bottom-full mb-1.5 left-1/2 -translate-x-1/2 w-48 p-2.5 bg-slate-900 text-white text-xs rounded-lg shadow-xl pointer-events-none">
            <div className="flex justify-between items-center pb-1 mb-1.5 border-b border-slate-700">
              <span className="font-bold flex items-center gap-1">
                <Icon className="w-3 h-3" /> {config.label}
              </span>
              <span className="font-black text-amber-400">{score}/100</span>
            </div>
            <div className="space-y-1">
              {Object.entries(breakdown).map(([factor, pts]) => (
                <div key={factor} className="flex justify-between text-[11px] text-slate-300">
                  <span className="truncate pr-1">{factor}</span>
                  <span className="font-semibold text-emerald-400 shrink-0">+{pts}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="relative inline-block">
      <div
        onMouseEnter={() => setShowTooltip(true)}
        onMouseLeave={() => setShowTooltip(false)}
        className={`group flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs font-medium cursor-pointer transition-all duration-150 ${config.bg}`}
      >
        <div className="flex items-center gap-1.5">
          <span className={`p-1 rounded-full ${config.badgeBg} flex items-center justify-center`}>
            <Icon className="w-3 h-3" />
          </span>
          <div>
            <div className="flex items-center gap-1.5">
              <span className="font-extrabold text-[13px]">{score}</span>
              <span className="text-[10px] uppercase tracking-wider font-bold opacity-85">/ 100</span>
              <span className="text-[11px] font-semibold">{config.label}</span>
            </div>
            {/* Mini visual score progress bar */}
            <div className="w-24 h-1.5 bg-black/10 rounded-full mt-1 overflow-hidden">
              <div
                className={`h-full rounded-full transition-all duration-300 ${config.barBg}`}
                style={{ width: `${Math.min(100, Math.max(5, score))}%` }}
              />
            </div>
          </div>
        </div>
      </div>

      {/* Hover breakdown tooltip */}
      {showTooltip && breakdown && Object.keys(breakdown).length > 0 && (
        <div className="absolute z-50 bottom-full mb-2 left-0 w-60 p-3 bg-slate-900/95 backdrop-blur-sm text-white text-xs rounded-xl shadow-2xl border border-slate-700 pointer-events-none transition-all">
          <div className="flex justify-between items-center pb-2 mb-2 border-b border-slate-700">
            <span className="font-bold flex items-center gap-1.5 text-slate-100">
              <Icon className="w-3.5 h-3.5" /> {config.label} Breakdown
            </span>
            <span className="px-1.5 py-0.5 rounded bg-slate-800 font-extrabold text-amber-400">
              {score} pts
            </span>
          </div>
          <div className="space-y-1.5 max-h-48 overflow-y-auto pr-1">
            {Object.entries(breakdown).map(([factor, pts]) => (
              <div key={factor} className="flex justify-between items-center text-[11px]">
                <span className="text-slate-300 truncate pr-2">{factor}</span>
                <span className="font-bold text-emerald-400 shrink-0">+{pts} pts</span>
              </div>
            ))}
          </div>
          <div className="pt-2 mt-2 border-t border-slate-800 flex justify-between items-center text-[10px] text-slate-400">
            <span>Calibrated via Company Settings</span>
            <ChevronRight className="w-3 h-3" />
          </div>
        </div>
      )}
    </div>
  );
}
