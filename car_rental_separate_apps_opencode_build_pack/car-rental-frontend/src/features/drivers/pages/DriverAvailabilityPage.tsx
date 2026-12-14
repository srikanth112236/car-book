import React, { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { useAuthStore } from '@/app/store';
import { useBranchStore } from '@/app/branch-store';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Modal } from '@/shared/components/ui/Modal';
import { Input } from '@/shared/components/ui/Input';
import { Select } from '@/shared/components/ui/Select';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';

export const DriverAvailabilityPage: React.FC = () => {
  const navigate = useNavigate();
  const toast = useToast();
  const { user } = useAuthStore();
  const { activeBranchName } = useBranchStore();
  const isDriverUser =
    user?.role === 'DRIVER' || Boolean((user as any)?.isDriver) || Boolean((user as any)?.driverId);
  const queryClient = useQueryClient();
  const [onBreak, setOnBreak] = useState(false);
  const [breakSaving, setBreakSaving] = useState(false);
  const [requestOpen, setRequestOpen] = useState(false);
  const [requestType, setRequestType] = useState<'leave' | 'swap'>('leave');
  const [requestFrom, setRequestFrom] = useState(new Date().toISOString().slice(0, 10));
  const [requestTo, setRequestTo] = useState(new Date().toISOString().slice(0, 10));
  const [requestReason, setRequestReason] = useState('');
  const [targetDriverId, setTargetDriverId] = useState('');
  const [requestSaving, setRequestSaving] = useState(false);

  const { data: driverData, refetch } = useQuery({
    queryKey: ['driver', 'profile', user?.email],
    queryFn: async () => {
      const drivers = await api<any[]>('/drivers').catch(() => []);
      return drivers.find(
        (d) =>
          d.email?.toLowerCase() === user?.email?.toLowerCase() ||
          d._id === (user as any)?.driverId ||
          (user?.phone && d.phone === user.phone),
      ) || null;
    },
  });

  const readiness = useQuery({
    queryKey: ['driver', 'readiness', user?.email],
    queryFn: () => api<any>('/drivers/me/readiness'),
    enabled: isDriverUser && Boolean(user?.email || user?.phone || (user as any)?.driverId),
    refetchInterval: 60_000,
  });

  const roster = useQuery({
    queryKey: ['driver', 'roster'],
    queryFn: () =>
      api<{
        days: Array<{
          date: string;
          day: string;
          shiftStart: string | null;
          shiftEnd: string | null;
          preferredShift: string | null;
          status: string;
        }>;
      }>('/drivers/me/roster').catch(() => null),
    refetchInterval: 60_000,
  });

  const shiftRequests = useQuery({
    queryKey: ['driver', 'shift-requests'],
    queryFn: () => api<any[]>('/drivers/me/shift-requests').catch(() => []),
  });

  const swapOptions = useQuery({
    queryKey: ['driver', 'swap-options'],
    queryFn: () => api<any[]>('/drivers/me/swap-options').catch(() => []),
    enabled: requestOpen && requestType === 'swap',
  });

  const submitShiftRequest = async () => {
    if (requestReason.trim().length < 5) {
      toast('Add a short reason for the request', 'danger');
      return;
    }
    if (requestType === 'swap' && !targetDriverId) {
      toast('Choose a driver to swap with', 'danger');
      return;
    }
    setRequestSaving(true);
    try {
      await api('/drivers/me/shift-requests', {
        method: 'POST',
        body: {
          type: requestType,
          fromDate: requestFrom,
          toDate: requestTo,
          reason: requestReason.trim(),
          ...(requestType === 'swap' ? { targetDriverId } : {}),
        },
      });
      toast('Request submitted for fleet manager approval', 'ok');
      setRequestOpen(false);
      setRequestReason('');
      setTargetDriverId('');
      await queryClient.invalidateQueries({ queryKey: ['driver', 'shift-requests'] });
      await queryClient.invalidateQueries({ queryKey: ['driver', 'roster'] });
    } catch (err: any) {
      toast(err?.message || 'Could not submit roster request', 'danger');
    } finally {
      setRequestSaving(false);
    }
  };

  useEffect(() => {
    const status = String(readiness.data?.driver?.status || driverData?.status || '');
    if (status) setOnBreak(status === 'Off Duty' || status === 'On Leave' || status === 'Inactive');
  }, [readiness.data?.driver?.status, driverData?.status]);

  const handleToggleBreak = async () => {
    if (!isDriverUser) {
      toast('Admin preview is read-only. Use driver impersonation to change duty status.', 'info');
      return;
    }
    const nextState = !onBreak;
    setBreakSaving(true);
    try {
      await api('/drivers/me/status', {
        method: 'PATCH',
        body: { status: nextState ? 'Off Duty' : 'Available' },
      });
      setOnBreak(nextState);
      await refetch();
      toast(nextState ? 'Break started. Dispatch will pause assignments.' : 'Back on duty. Dispatch can assign trips again.', 'ok');
    } catch (err: any) {
      toast(err?.message || 'Could not update duty status', 'danger');
    } finally {
      setBreakSaving(false);
    }
  };

  return (
    <div className="p-4 sm:p-6 max-w-6xl mx-auto space-y-6 bg-slate-50 min-h-screen">
      <div className="bg-slate-900 text-white p-5 rounded-2xl shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="flex items-center gap-3.5">
          <div className="w-12 h-12 bg-amber-500 text-slate-950 font-black rounded-xl flex items-center justify-center text-2xl shadow-sm">
            📅
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-xl font-black text-white tracking-tight">Duty Roster & Availability</h1>
              <span className={`text-[10px] font-extrabold px-2.5 py-0.5 rounded-full border ${
                onBreak
                  ? 'bg-amber-500/20 text-amber-300 border-amber-500/30'
                  : 'bg-emerald-500/20 text-emerald-400 border-emerald-500/30'
              }`}>
                {onBreak ? 'OFF DUTY' : 'AVAILABLE'}
              </span>
            </div>
            <p className="text-xs text-slate-300 mt-0.5">
              Hub: <strong className="text-amber-400">{activeBranchName}</strong> | Driver: <strong>{user?.name || 'Driver'}</strong>
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            onClick={() => void handleToggleBreak()}
            loading={breakSaving}
            className={`font-bold text-xs shadow-xs ${
              onBreak
                ? 'bg-emerald-500 hover:bg-emerald-400 text-slate-950'
                : 'bg-amber-600 hover:bg-amber-500 text-white'
            }`}
          >
            {onBreak ? 'Resume duty' : 'Take a break'}
          </Button>
          <Button
            onClick={() => navigate('/driver/duty')}
            className="bg-slate-800 hover:bg-slate-700 text-slate-200 font-bold text-xs border border-slate-700"
          >
            Duty Console →
          </Button>
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Preferred shift</span>
          <span className="text-xl font-black text-slate-900 block">
            {readiness.data?.roster?.preferredShift || driverData?.preferredShift || 'Not configured'}
          </span>
          <p className="text-[11px] text-slate-500">
            {readiness.data?.roster?.shiftStart || readiness.data?.roster?.shiftEnd
              ? `${readiness.data.roster.shiftStart || '—'} to ${readiness.data.roster.shiftEnd || '—'}`
              : 'Set by your fleet manager.'}
          </p>
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Assigned vehicle</span>
          <span className="text-xl font-black text-slate-900 block">
            {readiness.data?.vehicle?.name || driverData?.assignedVehicle || 'Not assigned'}
          </span>
          <span className="font-mono text-xs text-indigo-600 font-bold block">
            {readiness.data?.vehicle?.registrationNumber || driverData?.assignedVehiclePlate || '—'}
          </span>
          {readiness.data?.vehicle && (
            <p className="text-[11px] text-slate-500">
              {readiness.data.vehicle.status} ·{' '}
              {readiness.data.vehicle.currentKm != null ? `${readiness.data.vehicle.currentKm} km` : 'odometer unavailable'}
            </p>
          )}
        </Card>

        <Card className="p-5 bg-white border border-slate-200 shadow-xs space-y-2">
          <span className="text-slate-500 font-bold uppercase text-[10px] tracking-wider block">Duty status</span>
          <span className={`text-xl font-black block ${onBreak ? 'text-amber-700' : 'text-emerald-700'}`}>
            {onBreak ? 'On break' : 'Available'}
          </span>
          <p className="text-[11px] text-slate-500">Updates the dispatch radar through the backend.</p>
        </Card>
      </div>

      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-3">
        <CardTitle>Shift roster</CardTitle>
        <CardDescription>Published by your fleet manager on the driver record.</CardDescription>
        {readiness.data?.roster?.published ? (
          <div className="grid gap-2 text-xs sm:grid-cols-3">
            <div className="rounded-lg border border-slate-200 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Shift</span>
              <strong className="text-slate-900">{readiness.data.roster.preferredShift || '—'}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Starts</span>
              <strong className="text-slate-900">{readiness.data.roster.shiftStart || '—'}</strong>
            </div>
            <div className="rounded-lg border border-slate-200 p-3">
              <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">Ends</span>
              <strong className="text-slate-900">{readiness.data.roster.shiftEnd || '—'}</strong>
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
            No shift roster has been published for this driver yet. Ask your fleet manager to set the shift
            preference, start and end time on your driver record.
          </div>
        )}
      </Card>

      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-3">
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <CardTitle>Next 7 days</CardTitle>
            <CardDescription>Your published shift pattern and approved leave.</CardDescription>
          </div>
          <Button
            variant="secondary"
            onClick={() => setRequestOpen(true)}
            className="font-bold text-xs"
          >
            Request leave / swap
          </Button>
        </div>
        <div className="grid gap-2 sm:grid-cols-7">
          {(roster.data?.days || []).map((day) => (
            <div
              key={day.date}
              className={`rounded-xl border p-3 text-xs ${
                day.status === 'on_leave'
                  ? 'border-amber-200 bg-amber-50'
                  : day.status === 'scheduled'
                    ? 'border-emerald-200 bg-emerald-50'
                    : 'border-slate-200 bg-slate-50'
              }`}
            >
              <div className="font-black text-slate-900">{day.day}</div>
              <div className="text-[10px] text-slate-500">{day.date}</div>
              <div className="mt-2 font-bold text-slate-800">
                {day.status === 'on_leave'
                  ? 'Leave approved'
                  : day.shiftStart || day.shiftEnd
                    ? `${day.shiftStart || '—'}–${day.shiftEnd || '—'}`
                    : 'Flexible'}
              </div>
            </div>
          ))}
          {!roster.data?.days?.length && (
            <p className="text-xs text-slate-500 sm:col-span-7">Roster not available yet.</p>
          )}
        </div>
        {shiftRequests.data?.length ? (
          <div className="space-y-1 border-t border-slate-100 pt-3">
            <p className="text-[10px] font-bold uppercase tracking-wide text-slate-500">My requests</p>
            {shiftRequests.data.slice(0, 3).map((request: any) => (
              <div key={request._id} className="flex items-center justify-between gap-2 text-xs">
                <span className="capitalize text-slate-700">
                  {request.type} · {new Date(request.fromDate).toLocaleDateString('en-IN')} –{' '}
                  {new Date(request.toDate).toLocaleDateString('en-IN')}
                </span>
                <span className="font-bold capitalize text-slate-500">{request.status}</span>
              </div>
            ))}
          </div>
        ) : null}
      </Card>

      <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-3">
        <CardTitle>Vehicle readiness</CardTitle>
        <CardDescription>Readiness is derived from your active or current/default fleet assignment.</CardDescription>
        {readiness.data?.vehicle ? (
          <div className="space-y-3">
            <div className="grid gap-2 text-xs sm:grid-cols-4">
              <Readiness label="Vehicle" value={readiness.data.vehicle.name} />
              <Readiness label="Registration" value={readiness.data.vehicle.registrationNumber} />
              <Readiness label="Odometer" value={readiness.data.vehicle.currentKm != null ? `${readiness.data.vehicle.currentKm} km` : 'Not available'} />
              <Readiness label="Fuel type" value={readiness.data.vehicle.fuelType || 'Not available'} />
            </div>
            {readiness.data.vehicle.documents?.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Documents</p>
                <ul className="divide-y divide-slate-100 text-xs">
                  {readiness.data.vehicle.documents.map((doc: any) => (
                    <li key={doc.key} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="font-semibold text-slate-700">{doc.label}</span>
                      <span className={`font-bold ${doc.status === 'expired' ? 'text-rose-700' : doc.status === 'expiring' ? 'text-amber-700' : doc.status === 'valid' ? 'text-emerald-700' : 'text-slate-500'}`}>
                        {doc.status === 'missing' ? 'Not on file' : doc.status}{doc.daysLeft != null ? ` · ${doc.daysLeft}d` : ''}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {readiness.data.vehicle.compliance?.length > 0 && (
              <div className="space-y-1">
                <p className="text-[10px] font-bold uppercase tracking-wide text-slate-400">Compliance dates</p>
                <ul className="divide-y divide-slate-100 text-xs">
                  {readiness.data.vehicle.compliance.map((row: any) => (
                    <li key={row.key} className="flex items-center justify-between gap-2 py-1.5">
                      <span className="font-semibold text-slate-700">{row.label}</span>
                      <span className="font-bold text-slate-600">{row.expiry ? new Date(row.expiry).toLocaleDateString() : 'Not recorded'}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 p-6 text-center text-xs text-slate-500">
            {readiness.data?.message || 'No vehicle is currently assigned to an active trip.'}
          </div>
        )}
      </Card>

      <Modal open={requestOpen} onClose={() => setRequestOpen(false)} title="Request leave or shift swap">
        <div className="space-y-3 text-xs">
          <label className="block font-bold text-slate-700">
            Request type
            <Select
              value={requestType}
              onChange={(value) => setRequestType(value as 'leave' | 'swap')}
              options={[
                { value: 'leave', label: 'Leave' },
                { value: 'swap', label: 'Shift swap' },
              ]}
              className="mt-1"
            />
          </label>
          {requestType === 'swap' && (
            <label className="block font-bold text-slate-700">
              Swap with driver
              <Select
                value={targetDriverId}
                onChange={setTargetDriverId}
                options={[
                  { value: '', label: 'Choose a driver' },
                  ...(swapOptions.data || []).map((driver: any) => ({
                    value: String(driver._id),
                    label: `${driver.name}${driver.preferredShift ? ` · ${driver.preferredShift}` : ''}`,
                  })),
                ]}
                className="mt-1"
              />
            </label>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="block font-bold text-slate-700">
              From
              <Input
                type="date"
                value={requestFrom}
                onChange={(e) => setRequestFrom(e.target.value)}
                className="mt-1"
              />
            </label>
            <label className="block font-bold text-slate-700">
              To
              <Input
                type="date"
                value={requestTo}
                onChange={(e) => setRequestTo(e.target.value)}
                className="mt-1"
              />
            </label>
          </div>
          <label className="block font-bold text-slate-700">
            Reason
            <Textarea
              value={requestReason}
              onChange={(e) => setRequestReason(e.target.value)}
              rows={3}
              className="mt-1"
              placeholder="Family emergency, medical appointment, shift exchange…"
            />
          </label>
          <div className="flex justify-end gap-2 border-t border-slate-200 pt-3">
            <Button variant="secondary" onClick={() => setRequestOpen(false)}>Cancel</Button>
            <Button onClick={() => void submitShiftRequest()} loading={requestSaving}>
              Submit request
            </Button>
          </div>
        </div>
      </Modal>
    </div>
  );
};

function Readiness({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-slate-200 p-3">
      <span className="block text-[10px] font-bold uppercase tracking-wide text-slate-400">{label}</span>
      <strong className="text-slate-900">{value}</strong>
    </div>
  );
}
