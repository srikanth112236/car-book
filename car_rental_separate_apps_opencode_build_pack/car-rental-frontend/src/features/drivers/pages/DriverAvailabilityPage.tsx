import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { useToast } from '@/shared/components/feedback/Toast';

export const DriverAvailabilityPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuthStore();
  const { activeBranchName } = useBranchStore();

  const [onBreak, setOnBreak] = useState(false);
  const [breakType, setBreakType] = useState<'meal' | 'rest' | 'fuel'>('meal');
  const [shiftPreference, setShiftPreference] = useState<'morning' | 'general' | 'evening' | 'night'>('morning');

  // Days schedule state
  const [weeklySchedule, setWeeklySchedule] = useState([
    { day: 'Monday', active: true, shift: '06:00 AM - 02:00 PM', shiftType: 'Morning' },
    { day: 'Tuesday', active: true, shift: '06:00 AM - 02:00 PM', shiftType: 'Morning' },
    { day: 'Wednesday', active: true, shift: '06:00 AM - 02:00 PM', shiftType: 'Morning' },
    { day: 'Thursday', active: true, shift: '06:00 AM - 02:00 PM', shiftType: 'Morning' },
    { day: 'Friday', active: true, shift: '06:00 AM - 02:00 PM', shiftType: 'Morning' },
    { day: 'Saturday', active: true, shift: '02:00 PM - 10:00 PM', shiftType: 'Evening / Weekend' },
    { day: 'Sunday', active: false, shift: 'Rest Day (Off)', shiftType: 'Weekly Off' },
  ]);

  // Fetch driver record matching user
  const { data: driverData } = useQuery({
    queryKey: ['driver', 'profile', user?.email],
    queryFn: async () => {
      const drivers = await api<any[]>('/drivers?limit=50').catch(() => []);
      const match = drivers.find(
        (d) =>
          d.email?.toLowerCase() === user?.email?.toLowerCase() ||
          d._id === (user as any)?.driverId ||
          (user?.phone && d.phone === user.phone),
      );
      return match || drivers[0] || null;
    },
  });

  const toggleDay = (index: number) => {
    setWeeklySchedule((prev) => {
      const next = [...prev];
      next[index] = { ...next[index], active: !next[index].active };
      return next;
    });
    toast('Weekly duty schedule updated!', 'ok');
  };

  const handleToggleBreak = (type: 'meal' | 'rest' | 'fuel') => {
    setBreakType(type);
    const nextState = !onBreak;
    setOnBreak(nextState);
    if (nextState) {
      toast(`☕ ${type.toUpperCase()} break logged. Dispatch radar notified to pause assignments.`, 'info');
    } else {
      toast('🟢 You are back from break and available for dispatch!', 'ok');
    }
  };

  return (
    <div className="p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen font-sans">
      {/* Top Banner */}
      <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-amber-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-2xl shadow-sm">
            📅
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-white tracking-tight">Duty Roster & Fleet Availability</h1>
              <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                onBreak
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30 animate-pulse'
                  : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
              }`}>
                {onBreak ? `ON ${breakType.toUpperCase()} BREAK` : 'DUTY ROSTER ACTIVE'}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Hub: <strong className="text-amber-400">{activeBranchName}</strong> | Chauffeur: <strong>{user?.name || 'Chauffeur'}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => handleToggleBreak(onBreak ? breakType : 'meal')}
            className={`font-bold text-xs shadow-xs ${
              onBreak
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-amber-600 hover:bg-amber-500 text-white'
            }`}
          >
            {onBreak ? '▶ Resume Duty from Break' : '☕ Take 30-Min Meal Break'}
          </Button>

          <Button
            onClick={() => navigate('/driver/duty')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700"
          >
            🚖 Duty Console &rarr;
          </Button>
        </div>
      </div>

      {/* Break Status Callout */}
      {onBreak && (
        <Card className="p-4 bg-amber-50 border border-amber-300 shadow-sm flex items-center justify-between gap-3 text-xs text-amber-950">
          <div className="flex items-center gap-2.5">
            <span className="text-xl">☕</span>
            <div>
              <span className="font-extrabold block text-sm">Meal / Rest Break Active</span>
              <span>Your status is temporarily paused on the Admin Dispatch Radar. You will not receive urgent trip alerts until you resume.</span>
            </div>
          </div>
          <Button
            onClick={() => handleToggleBreak(breakType)}
            className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs shrink-0"
          >
            Resume Duty Now
          </Button>
        </Card>
      )}

      {/* Shift & Allocation Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Assigned Shift</span>
          <span className="text-xl font-black text-slate-900 block">Morning Shift (A)</span>
          <span className="text-xs text-emerald-600 font-bold block">06:00 AM – 02:00 PM (8 Hours)</span>
          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            Overtime starts after 8 hours of completed duty.
          </p>
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Allocated Fleet Car</span>
          <span className="text-xl font-black text-slate-900 block">
            {driverData?.assignedVehicle || 'Toyota Innova Crysta'}
          </span>
          <span className="font-mono text-xs text-indigo-600 font-bold block">
            Plate: TS-09-EX-1008
          </span>
          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            Fuel: <strong className="text-emerald-700">85% Full</strong> | Fastag: <strong className="text-slate-800">₹1,450</strong>
          </p>
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Weekly Duty Status</span>
          <span className="text-xl font-black text-emerald-600 block">6 Days On / 1 Day Off</span>
          <span className="text-xs text-slate-500 font-medium block">Sunday Roster Rest Day</span>
          <p className="text-[11px] text-slate-500 pt-1 border-t border-slate-100">
            Compliant with Motor Transport Workers Act.
          </p>
        </Card>
      </div>

      {/* Weekly Schedule Planner */}
      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-3">
          <div>
            <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
              <span>🗓️</span> Weekly Duty Calendar & Roster Preferences
            </CardTitle>
            <CardDescription>Configure your standard availability for upcoming dispatch batches</CardDescription>
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500">Preferred Shift:</span>
            <select
              value={shiftPreference}
              onChange={(e) => {
                setShiftPreference(e.target.value as any);
                toast(`Shift preference changed to ${e.target.value}`, 'ok');
              }}
              className="bg-slate-100 border border-slate-300 text-slate-800 text-xs font-bold rounded-lg px-2.5 py-1.5 outline-none cursor-pointer"
            >
              <option value="morning">Morning (06:00 - 14:00)</option>
              <option value="general">General (09:00 - 18:00)</option>
              <option value="evening">Evening (14:00 - 22:00)</option>
              <option value="night">Night Outstation (22:00 - 06:00)</option>
            </select>
          </div>
        </div>

        <div className="space-y-2.5">
          {weeklySchedule.map((item, idx) => (
            <div
              key={item.day}
              className={`p-3.5 rounded-xl border flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition-all ${
                item.active
                  ? 'bg-slate-50 border-slate-200'
                  : 'bg-slate-100/60 border-dashed border-slate-300 opacity-60'
              }`}
            >
              <div className="flex items-center gap-3">
                <span className={`w-3 h-3 rounded-full ${item.active ? 'bg-emerald-500' : 'bg-slate-400'}`} />
                <div>
                  <span className="font-bold text-slate-900 text-sm">{item.day}</span>
                  <span className="text-xs text-slate-500 ml-2 font-mono">{item.shift}</span>
                </div>
              </div>

              <div className="flex items-center gap-3">
                <span className={`text-[10px] font-bold px-2.5 py-0.5 rounded-md border ${
                  item.active ? 'bg-emerald-50 text-emerald-800 border-emerald-200' : 'bg-slate-200 text-slate-700 border-slate-300'
                }`}>
                  {item.shiftType}
                </span>

                <Button
                  onClick={() => toggleDay(idx)}
                  className={`text-xs font-bold px-3 py-1 ${
                    item.active
                      ? 'bg-white border border-slate-300 text-slate-700 hover:bg-slate-100'
                      : 'bg-emerald-600 text-white hover:bg-emerald-700'
                  }`}
                >
                  {item.active ? 'Mark Off' : 'Set Available'}
                </Button>
              </div>
            </div>
          ))}
        </div>
      </Card>

      {/* Vehicle Readiness & Health Card */}
      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
        <div>
          <CardTitle className="text-base font-bold text-slate-900 flex items-center gap-2">
            <span>🚘</span> Assigned Vehicle Health & Readiness Monitor
          </CardTitle>
          <CardDescription>Live operational metrics for your assigned vehicle</CardDescription>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-4 gap-4 text-xs">
          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Fuel / Battery Level</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-black text-emerald-700">85%</span>
              <span className="text-xs text-slate-500">Full</span>
            </div>
            <div className="w-full bg-slate-200 rounded-full h-2 mt-2">
              <div className="bg-emerald-500 h-2 rounded-full w-[85%]" />
            </div>
            <span className="text-[10px] text-slate-500 block mt-1">Estimated Range: ~520 KM</span>
          </div>

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Fastag Toll Balance</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-black text-indigo-700">₹1,450.00</span>
            </div>
            <span className="text-[10px] text-emerald-600 font-bold block mt-2">✓ Auto-recharge active</span>
            <span className="text-[10px] text-slate-500 block">Bank: ICICI Fastag Tagged</span>
          </div>

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Odometer & Service Due</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-2xl font-black text-slate-800">45,200</span>
              <span className="text-xs text-slate-500">KM</span>
            </div>
            <span className="text-[10px] text-amber-700 font-bold block mt-2">Service Due in 3,800 KM</span>
            <span className="text-[10px] text-slate-500 block">Last serviced at 40,000 KM</span>
          </div>

          <div className="bg-slate-50 p-4 rounded-xl border border-slate-200 space-y-1">
            <span className="text-slate-500 uppercase text-[10px] font-bold">Insurance & PUC Permit</span>
            <div className="flex items-baseline gap-1 mt-1">
              <span className="text-lg font-black text-emerald-700">Valid ✓</span>
            </div>
            <span className="text-[10px] text-slate-700 block mt-2">PUC: Exp. Dec 2026</span>
            <span className="text-[10px] text-slate-700 block">Comprehensive Ins. Active</span>
          </div>
        </div>
      </Card>
    </div>
  );
};
