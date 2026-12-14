import { useEffect, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Driver } from '@/features/drivers/types';

export function DriverProfilePage() {
  const toast = useToast();
  const queryClient = useQueryClient();
  const { data: driver, isLoading } = useQuery({
    queryKey: ['driver', 'me'],
    queryFn: () => api<Driver>('/drivers/me'),
  });
  const { data: readiness } = useQuery({
    queryKey: ['driver', 'readiness'],
    queryFn: () => api<any>('/drivers/me/readiness').catch(() => null),
    refetchInterval: 60_000,
  });
  const { data: feedback } = useQuery({
    queryKey: ['driver', 'feedback'],
    queryFn: () => api<any>('/drivers/me/feedback').catch(() => null),
    refetchInterval: 60_000,
  });

  const [form, setForm] = useState({
    name: '',
    phone: '',
    email: '',
    address: '',
    emergencyContactName: '',
    emergencyContactPhone: '',
  });
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!driver) return;
    setForm({
      name: driver.name || '',
      phone: driver.phone || '',
      email: driver.email || '',
      address: driver.address || '',
      emergencyContactName: driver.emergencyContactName || '',
      emergencyContactPhone: driver.emergencyContactPhone || '',
    });
  }, [driver]);

  const save = async () => {
    setSaving(true);
    try {
      await api('/drivers/me', { method: 'PATCH', body: form });
      toast('Driver profile updated', 'ok');
      await queryClient.invalidateQueries({ queryKey: ['driver'] });
    } catch (err: any) {
      toast(err?.message || 'Could not update driver profile', 'danger');
    } finally {
      setSaving(false);
    }
  };

  if (isLoading || !driver) {
    return <div className="p-6 text-sm text-slate-500">Loading driver profile…</div>;
  }

  return (
    <div className="space-y-5 p-4 pb-8 sm:p-6">
      <PageHeader
        title={driver.name}
        description={`${driver.phone} · ${driver.preferredShift || 'Shift not set'}`}
        actions={
          <Badge tone={driver.documentReviewStatus === 'approved' ? 'ok' : 'warning'}>
            {driver.documentReviewStatus === 'approved' ? 'Documents verified' : 'Documents need review'}
          </Badge>
        }
      />

      <div className="grid gap-3 sm:grid-cols-4">
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Rating</span>
          <div className="mt-1 text-2xl font-black text-amber-600">
            {Number(feedback?.rating ?? driver.rating ?? 0).toFixed(2)}
          </div>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Reviews</span>
          <div className="mt-1 text-2xl font-black text-slate-900">{feedback?.reviewCount ?? 0}</div>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Shift</span>
          <div className="mt-1 text-lg font-black text-slate-900">
            {driver.shiftStart || '—'}–{driver.shiftEnd || '—'}
          </div>
        </Card>
        <Card className="p-4">
          <span className="text-[10px] font-bold uppercase text-slate-500">Vehicle</span>
          <div className="mt-1 text-lg font-black text-slate-900">
            {readiness?.vehicle?.registrationNumber || 'Not assigned'}
          </div>
        </Card>
      </div>

      <Card className="space-y-3 p-4">
        <CardTitle>Contact & emergency details</CardTitle>
        <CardDescription>Keep these details current for dispatch and safety calls.</CardDescription>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="text-xs font-bold text-slate-700">
            Full name
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Phone
            <Input value={form.phone} onChange={(e) => setForm({ ...form, phone: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Email
            <Input value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Address
            <Input value={form.address} onChange={(e) => setForm({ ...form, address: e.target.value })} className="mt-1" />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Emergency contact name
            <Input
              value={form.emergencyContactName}
              onChange={(e) => setForm({ ...form, emergencyContactName: e.target.value })}
              className="mt-1"
            />
          </label>
          <label className="text-xs font-bold text-slate-700">
            Emergency contact phone
            <Input
              value={form.emergencyContactPhone}
              onChange={(e) => setForm({ ...form, emergencyContactPhone: e.target.value })}
              className="mt-1"
            />
          </label>
        </div>
        <div className="flex justify-end border-t border-slate-200 pt-3">
          <Button onClick={() => void save()} loading={saving}>Save profile</Button>
        </div>
      </Card>

      <Card className="space-y-2 p-4">
        <CardTitle>Licence & compliance</CardTitle>
        <div className="grid gap-2 text-xs sm:grid-cols-2">
          <Info label="Licence number" value={driver.licenseNumber || '—'} />
          <Info label="Licence type" value={driver.licenseType || '—'} />
          <Info label="Licence expiry" value={driver.licenseExpiry ? new Date(driver.licenseExpiry).toLocaleDateString('en-IN') : '—'} />
          <Info label="Experience" value={driver.drivingExperienceYears ? `${driver.drivingExperienceYears} years` : '—'} />
          <Info label="Badge expiry" value={(driver as any).badgeExpiry ? new Date((driver as any).badgeExpiry).toLocaleDateString('en-IN') : '—'} />
          <Info label="Medical expiry" value={(driver as any).medicalExpiry ? new Date((driver as any).medicalExpiry).toLocaleDateString('en-IN') : '—'} />
        </div>
      </Card>
    </div>
  );
}

function Info({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-200 px-3 py-2">
      <span className="text-slate-500">{label}</span>
      <span className="font-bold text-slate-900">{value}</span>
    </div>
  );
}
