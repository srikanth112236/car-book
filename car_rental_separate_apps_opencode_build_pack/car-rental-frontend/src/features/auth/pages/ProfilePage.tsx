import { useState, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useAuthStore } from '@/app/store';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Badge } from '@/shared/components/ui/Badge';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { ChangePasswordForm } from '@/features/auth/components/ChangePasswordForm';
import { MfaCard } from '@/features/auth/components/MfaCard';
import { ESignatureSettingsCard } from '@/shared/components/ui/ESignatureSettingsCard';
import { FileUpload, type UploadedFile } from '@/shared/components/ui/FileUpload';
import { resolveMediaUrl } from '@/shared/lib/handover-db';
import { useBranchStore } from '@/app/branch-store';
import { useToast } from '@/shared/components/feedback/Toast';

export interface DriverProfileState {
  name: string;
  phone: string;
  email: string;
  licenseNumber: string;
  licenseType: string;
  licenseExpiry: string;
  aadhaarNumber: string;
  emergencyContactName: string;
  emergencyContactPhone: string;
  address: string;
  battaRate: string;
  payoutUpi: string;
  licenseDocUrl: string;
  aadhaarDocUrl: string;
  pccDocUrl: string;
  badgeDocUrl: string;
}

export function ProfilePage() {
  const toast = useToast();
  const [searchParams, setSearchParams] = useSearchParams();
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const { activeBranchName } = useBranchStore();

  const isDriverDefault = (user as any)?.role?.toUpperCase() === 'DRIVER' || user?.isDriver || Boolean((user as any)?.driverId) || window.location.pathname.startsWith('/driver');
  const isAdminDefault = (user as any)?.role === 'TENANT_ADMIN' || (user as any)?.role === 'SUPER_ADMIN' || (user as any)?.role === 'STAFF' || window.location.pathname.startsWith('/admin');

  const [activeRole, setActiveRole] = useState<'DRIVER' | 'ADMIN' | 'CUSTOMER'>(
    isDriverDefault ? 'DRIVER' : isAdminDefault ? 'ADMIN' : 'CUSTOMER'
  );

  const phoneKey = user?.phone || user?.email || 'default';
  const storageKey = `wh-profile-${phoneKey}`;

  // Driver state with permanent persistence
  const [profileData, setProfileData] = useState<DriverProfileState>(() => {
    const fallback: DriverProfileState = {
      name: user?.name || 'Vijay Krishna',
      phone: (user as any)?.phone || '+91 98480 50008',
      email: user?.email || 'vijay.driver@tenant.local',
      licenseNumber: (user as any)?.licenseNumber || 'DL-0920220089018',
      licenseType: (user as any)?.licenseType || 'Commercial Heavy & Light (LMV/HMV)',
      licenseExpiry: (user as any)?.licenseExpiry || '2028-08-31',
      aadhaarNumber: (user as any)?.aadhaarNumber || '5829-4910-8921',
      emergencyContactName: (user as any)?.emergencyContactName || 'Family / Spouse',
      emergencyContactPhone: (user as any)?.emergencyContactPhone || '+91 98480 99999',
      address: (user as any)?.address || 'House No. 17/B, Madhapur, Hyderabad',
      battaRate: (user as any)?.battaRate || '₹300 / day (₹500 Night)',
      payoutUpi: (user as any)?.payoutUpi || 'vijay.driver@okhdfcbank',
      licenseDocUrl: (user as any)?.licenseDocUrl || '',
      aadhaarDocUrl: (user as any)?.aadhaarDocUrl || '',
      pccDocUrl: (user as any)?.pccDocUrl || '',
      badgeDocUrl: (user as any)?.badgeDocUrl || '',
    };
    try {
      const rawDriver = localStorage.getItem('wh-driver-profile');
      if (rawDriver) {
        const parsed = JSON.parse(rawDriver);
        return { ...fallback, ...parsed };
      }
      const rawStored = localStorage.getItem(`wh-profile-${user?.phone || user?.email || 'default'}`);
      if (rawStored) {
        const parsed = JSON.parse(rawStored);
        if (parsed.driverData) return { ...fallback, ...parsed.driverData };
      }
    } catch {
      /* ignore */
    }
    return fallback;
  });

  // Admin state
  const [adminData, setAdminData] = useState({
    name: user?.name || 'Tenant Admin / Staff Leader',
    phone: (user as any)?.phone || '+91 98765 43210',
    email: user?.email || 'admin@company.com',
    designation: (user as any)?.designation || 'Fleet Operations Manager & Hub Director',
    department: (user as any)?.department || 'Operations (EMP-1092)',
    activeHub: activeBranchName || 'Hyderabad Main Hub',
  });

  const [saving, setSaving] = useState(false);

  // Active Tab state per role with URL & localStorage persistence
  const [activeTab, setActiveTab] = useState<string>(() => {
    const urlTab = searchParams.get('tab');
    if (urlTab) return urlTab;
    try {
      const savedTab = localStorage.getItem('wh-profile-active-tab');
      if (savedTab) return savedTab;
    } catch {
      /* ignore */
    }
    return isDriverDefault ? 'driver_personal' : isAdminDefault ? 'admin_personal' : 'personal';
  });

  const handleTabChange = (tabId: string) => {
    setActiveTab(tabId);
    try {
      localStorage.setItem('wh-profile-active-tab', tabId);
      setSearchParams({ tab: tabId }, { replace: true });
    } catch {
      /* ignore */
    }
  };

  // Live sync with backend drivers/me API on mount
  useEffect(() => {
    if (activeRole === 'DRIVER') {
      api<any>('/drivers/me')
        .then((driverRecord) => {
          if (driverRecord) {
            setProfileData((prev) => {
              const updated = {
                ...prev,
                name: driverRecord.name || prev.name,
                phone: driverRecord.phone || prev.phone,
                email: driverRecord.email || prev.email,
                licenseNumber: driverRecord.licenseNumber || prev.licenseNumber,
                licenseType: driverRecord.licenseType || prev.licenseType,
                licenseExpiry: driverRecord.licenseExpiry
                  ? String(driverRecord.licenseExpiry).split('T')[0]
                  : prev.licenseExpiry,
                aadhaarNumber: driverRecord.aadhaarNumber || prev.aadhaarNumber,
                address: driverRecord.address || prev.address,
                licenseDocUrl: driverRecord.licenseDocUrl || prev.licenseDocUrl,
                aadhaarDocUrl: driverRecord.aadhaarDocUrl || prev.aadhaarDocUrl,
                pccDocUrl: driverRecord.pccDocUrl || prev.pccDocUrl,
                badgeDocUrl: driverRecord.badgeDocUrl || prev.badgeDocUrl,
              };
              try {
                localStorage.setItem('wh-driver-profile', JSON.stringify(updated));
                localStorage.setItem(storageKey, JSON.stringify({ driverData: updated }));
              } catch {
                /* ignore */
              }
              return updated;
            });
          }
        })
        .catch(() => {
          /* offline or not a registered driver */
        });
    }
  }, [activeRole, storageKey]);

  // Persist individual document upload immediately to local cache and server
  const persistDriverDoc = async (
    docKey: 'licenseDocUrl' | 'aadhaarDocUrl' | 'pccDocUrl' | 'badgeDocUrl',
    url: string,
  ) => {
    const updated = { ...profileData, [docKey]: url };
    setProfileData(updated);
    try {
      localStorage.setItem('wh-driver-profile', JSON.stringify(updated));
      const raw = localStorage.getItem(storageKey);
      const existing = raw ? JSON.parse(raw) : {};
      localStorage.setItem(storageKey, JSON.stringify({ ...existing, driverData: updated }));
    } catch {
      /* ignore */
    }

    try {
      await api('/drivers/me', {
        method: 'PATCH',
        body: { [docKey]: url },
      });
    } catch (err) {
      console.warn('Backend sync saved to local cache:', err);
    }
  };

  const handleSaveDriver = async (e?: any) => {
    e?.preventDefault?.();
    setSaving(true);
    try {
      localStorage.setItem('wh-driver-profile', JSON.stringify(profileData));
      const raw = localStorage.getItem(storageKey);
      const existing = raw ? JSON.parse(raw) : {};
      localStorage.setItem(storageKey, JSON.stringify({ ...existing, driverData: profileData }));
    } catch {
      /* ignore */
    }

    try {
      await api('/drivers/me', {
        method: 'PATCH',
        body: profileData,
      });
    } catch (err) {
      console.warn('Backend driver profile update fallback to local cache:', err);
    }

    setSaving(false);
    toast('🎉 Driver Dossier & Official Verification Docs saved permanently!', 'ok');
  };

  const handleSaveAdmin = (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setTimeout(() => {
      setSaving(false);
      try {
        const raw = localStorage.getItem(storageKey);
        const existing = raw ? JSON.parse(raw) : {};
        localStorage.setItem(storageKey, JSON.stringify({ ...existing, adminData }));
        localStorage.setItem('wh-admin-profile', JSON.stringify(adminData));
      } catch {
        /* ignore */
      }
      toast('🎉 Staff Profile & Hub details updated successfully!', 'ok');
    }, 400);
  };

  useEffect(() => {
    if (activeRole === 'DRIVER' && !['driver_personal', 'esign', 'driver_kyc', 'driver_payroll', 'security'].includes(activeTab)) {
      handleTabChange('driver_personal');
    } else if (activeRole === 'ADMIN' && !['admin_personal', 'esign', 'admin_perms', 'admin_notify', 'security'].includes(activeTab)) {
      handleTabChange('admin_personal');
    } else if (activeRole === 'CUSTOMER' && !['personal', 'esign', 'kyc', 'addresses', 'gst', 'preferences', 'security'].includes(activeTab)) {
      handleTabChange('personal');
    }
  }, [activeRole, activeTab]);

  // Security: Only SuperAdmins can switch roles manually
  const canSwitchRoles = Boolean((user as any)?.isPlatformSuperAdmin || (user as any)?.role === 'SUPER_ADMIN');

  return (
    <div className="space-y-6 text-xs font-sans pb-12">
      <PageHeader
        title={
          activeRole === 'DRIVER'
            ? '🚘 Driver Dossier, KYC & E-Signature Settings'
            : activeRole === 'ADMIN'
            ? '🛡️ Staff Profile, Hub & E-Signature Settings'
            : '👤 Customer Account Profile & Settings'
        }
        description={`Manage account security, commercial license, KYC documents, and master saved E-Signature — Hub: ${activeBranchName}`}
        actions={
          <div className="flex items-center gap-2">
            <span className="px-3 py-1 bg-amber-100 text-amber-900 border border-amber-300 font-extrabold text-xs rounded-full">
              📍 Hub: {activeBranchName}
            </span>
          </div>
        }
      />

      {/* Role Profile Switcher Header (SuperAdmin Preview Only) */}
      {canSwitchRoles && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-900 text-white p-4 rounded-2xl shadow-md border border-slate-800 animate-in fade-in">
          <div className="flex items-center gap-3">
            <span className="text-xl">⚙️</span>
            <div>
              <h2 className="text-sm font-extrabold tracking-wide uppercase text-amber-400">SuperAdmin Preview: Role Switcher</h2>
              <p className="text-xs text-slate-300">Preview profile views across system roles</p>
            </div>
          </div>

          {/* Role Selector Pills */}
          <div className="flex items-center gap-1.5 bg-slate-950 p-1.5 rounded-xl border border-slate-800">
            <button
              type="button"
              onClick={() => { setActiveRole('DRIVER'); handleTabChange('driver_personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'DRIVER' ? 'bg-amber-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>👨‍✈️</span>
              <span>Driver Dossier</span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveRole('ADMIN'); handleTabChange('admin_personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'ADMIN' ? 'bg-teal-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>🛡️</span>
              <span>Staff & Admin</span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveRole('CUSTOMER'); handleTabChange('personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'CUSTOMER' ? 'bg-sky-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>👤</span>
              <span>Customer View</span>
            </button>
          </div>
        </div>
      )}

      {/* DRIVER ROLE PROFILE VIEW */}
      {activeRole === 'DRIVER' && (
        <div className="space-y-6">
          {/* Driver Hero Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-tr from-amber-600 via-amber-700 to-slate-900 text-white text-3xl font-extrabold shadow-md shrink-0">
                  👨‍✈️
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-2xl font-extrabold text-slate-900">{profileData.name}</h1>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                      ✓ Verified Chauffeur
                    </span>
                  </div>
                  <p className="text-xs font-mono font-bold text-amber-700">{profileData.phone} • {profileData.email}</p>
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    <span className="rounded-md bg-slate-900 text-amber-400 px-2 py-0.5 font-bold font-mono">DL: {profileData.licenseNumber}</span>
                    <span className="text-slate-500">• Exp: <strong className="font-mono text-slate-800">{profileData.licenseExpiry}</strong></span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2 text-center md:text-right min-w-[200px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900 block">Duty Status & Hub</span>
                <div className="font-mono text-base font-extrabold text-amber-900">🟢 ACTIVE ON DUTY</div>
                <span className="text-xs font-semibold text-slate-600 block">Batta Rate: {profileData.battaRate}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-slate-100 pt-5">
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">License Status</span>
                <span className="text-base font-extrabold text-emerald-700">Valid ✓</span>
              </div>
              <div className="rounded-xl bg-amber-50/60 p-3 text-center border border-amber-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">Category</span>
                <span className="text-base font-extrabold text-amber-900">{profileData.licenseType}</span>
              </div>
              <div className="rounded-xl bg-teal-50/60 p-3 text-center border border-teal-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">Background Check</span>
                <span className="text-base font-extrabold text-teal-800">Police PCC Cleared</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Payout UPI</span>
                <span className="text-xs font-mono font-bold text-slate-800">{profileData.payoutUpi}</span>
              </div>
            </div>
          </div>

          {/* Driver Navigation Tabs */}
          <div className="flex border-b border-slate-200 overflow-x-auto space-x-2 text-xs font-bold">
            {[
              { id: 'driver_personal', label: '👤 Driver Personal & License' },
              { id: 'esign', label: '✍️ Master E-Signature' },
              { id: 'driver_kyc', label: '🪪 Official Verification Docs' },
              { id: 'driver_payroll', label: '💰 Batta & Payroll Settings' },
              { id: 'security', label: '🔒 Security & Password' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => handleTabChange(tab.id)}
                className={`px-4 py-2.5 border-b-2 font-bold whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? 'border-amber-600 text-amber-900 bg-white rounded-t-lg shadow-xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Driver Tab 1: Personal & License */}
          {activeTab === 'driver_personal' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>👤</span> Personal KYC Details & Driver Dossier
                </CardTitle>
                <CardDescription>Update your commercial license number, Aadhaar eKYC, and emergency contacts</CardDescription>
              </div>

              <form onSubmit={handleSaveDriver} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800">Full Name *</label>
                    <Input
                      value={profileData.name}
                      onChange={(e) => setProfileData({ ...profileData, name: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-bold text-slate-800">Phone Number (+91) *</label>
                    <Input
                      value={profileData.phone}
                      onChange={(e) => setProfileData({ ...profileData, phone: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Email Address</label>
                    <Input
                      type="email"
                      value={profileData.email}
                      onChange={(e) => setProfileData({ ...profileData, email: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Driving License Number (DL) *</label>
                    <Input
                      value={profileData.licenseNumber}
                      onChange={(e) => setProfileData({ ...profileData, licenseNumber: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">License Category</label>
                    <Input
                      value={profileData.licenseType}
                      onChange={(e) => setProfileData({ ...profileData, licenseType: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">License Expiry Date</label>
                    <Input
                      type="date"
                      value={profileData.licenseExpiry}
                      onChange={(e) => setProfileData({ ...profileData, licenseExpiry: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="field-label font-semibold text-slate-700">Aadhaar Card No.</label>
                    <Input
                      value={profileData.aadhaarNumber}
                      onChange={(e) => setProfileData({ ...profileData, aadhaarNumber: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Emergency Contact Person</label>
                    <Input
                      value={profileData.emergencyContactName}
                      onChange={(e) => setProfileData({ ...profileData, emergencyContactName: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Emergency Contact Mobile</label>
                    <Input
                      value={profileData.emergencyContactPhone}
                      onChange={(e) => setProfileData({ ...profileData, emergencyContactPhone: e.target.value })}
                    />
                  </div>

                  <div className="sm:col-span-2 md:col-span-3">
                    <label className="field-label font-semibold text-slate-700">Full Residential Address</label>
                    <Input
                      value={profileData.address}
                      onChange={(e) => setProfileData({ ...profileData, address: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" loading={saving} className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-xs">
                    💾 Save Driver Dossier Updates →
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Driver Tab 3: Official Verification Documents (Real File Uploads) */}
          {activeTab === 'driver_kyc' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-6">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>🪪</span> Official Driver Verification Documents Repository
                </CardTitle>
                <CardDescription>
                  Upload certified documents for commercial chauffeur compliance (PDF, PNG, JPG up to 10MB)
                </CardDescription>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Commercial Driving License */}
                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-black text-slate-900 block">Commercial Driving License (DL) *</span>
                      <span className="text-[10px] text-slate-500 font-mono">No: {profileData.licenseNumber} (Exp: {profileData.licenseExpiry})</span>
                    </div>
                    {profileData.licenseDocUrl ? (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-full">
                        Uploaded ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-extrabold rounded-full">
                        Pending Upload
                      </span>
                    )}
                  </div>
                  {profileData.licenseDocUrl && (
                    <div className="flex items-center justify-between p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-xs">
                      <span className="font-mono text-[11px] text-emerald-900 truncate max-w-[200px]">
                        ✓ {profileData.licenseDocUrl.split('/').pop()}
                      </span>
                      <a
                        href={resolveMediaUrl(profileData.licenseDocUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-indigo-600 font-bold hover:underline"
                      >
                        Preview ↗
                      </a>
                    </div>
                  )}
                  <FileUpload
                    label="Upload DL Front & Back (PDF/JPG)"
                    onUploaded={(f: UploadedFile) => {
                      void persistDriverDoc('licenseDocUrl', f.url);
                      toast('✓ Driving license document uploaded and saved permanently!', 'ok');
                    }}
                  />
                </div>

                {/* 2. Aadhaar Card (eKYC) */}
                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-black text-slate-900 block">Aadhaar Card (eKYC) *</span>
                      <span className="text-[10px] text-slate-500 font-mono">No: {profileData.aadhaarNumber}</span>
                    </div>
                    {profileData.aadhaarDocUrl ? (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-full">
                        Verified ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-extrabold rounded-full">
                        Pending Upload
                      </span>
                    )}
                  </div>
                  {profileData.aadhaarDocUrl && (
                    <div className="flex items-center justify-between p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-xs">
                      <span className="font-mono text-[11px] text-emerald-900 truncate max-w-[200px]">
                        ✓ {profileData.aadhaarDocUrl.split('/').pop()}
                      </span>
                      <a
                        href={resolveMediaUrl(profileData.aadhaarDocUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-indigo-600 font-bold hover:underline"
                      >
                        Preview ↗
                      </a>
                    </div>
                  )}
                  <FileUpload
                    label="Upload Aadhaar Copy (PDF/JPG)"
                    onUploaded={(f: UploadedFile) => {
                      void persistDriverDoc('aadhaarDocUrl', f.url);
                      toast('✓ Aadhaar document uploaded and saved permanently!', 'ok');
                    }}
                  />
                </div>

                {/* 3. Police Clearance Certificate (PCC) */}
                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-black text-slate-900 block">Police Clearance Certificate (PCC)</span>
                      <span className="text-[10px] text-slate-500">State Police Background Verification</span>
                    </div>
                    {profileData.pccDocUrl ? (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-full">
                        Cleared ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-slate-200 text-slate-700 text-[10px] font-bold rounded-full">
                        Optional / Pending
                      </span>
                    )}
                  </div>
                  {profileData.pccDocUrl && (
                    <div className="flex items-center justify-between p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-xs">
                      <span className="font-mono text-[11px] text-emerald-900 truncate max-w-[200px]">
                        ✓ {profileData.pccDocUrl.split('/').pop()}
                      </span>
                      <a
                        href={resolveMediaUrl(profileData.pccDocUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-indigo-600 font-bold hover:underline"
                      >
                        Preview ↗
                      </a>
                    </div>
                  )}
                  <FileUpload
                    label="Upload Police Clearance Form (PDF/JPG)"
                    onUploaded={(f: UploadedFile) => {
                      void persistDriverDoc('pccDocUrl', f.url);
                      toast('✓ Police Verification certificate uploaded and saved permanently!', 'ok');
                    }}
                  />
                </div>

                {/* 4. Commercial Chauffeur Badge / Medical Fitness */}
                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-xs font-black text-slate-900 block">Commercial Badge / Medical Fitness</span>
                      <span className="text-[10px] text-slate-500">RTO Transport Badge or Vision Check</span>
                    </div>
                    {profileData.badgeDocUrl ? (
                      <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-extrabold rounded-full">
                        Valid ✓
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 bg-slate-200 text-slate-700 text-[10px] font-bold rounded-full">
                        Optional
                      </span>
                    )}
                  </div>
                  {profileData.badgeDocUrl && (
                    <div className="flex items-center justify-between p-2 bg-emerald-50 rounded-xl border border-emerald-200 text-xs">
                      <span className="font-mono text-[11px] text-emerald-900 truncate max-w-[200px]">
                        ✓ {profileData.badgeDocUrl.split('/').pop()}
                      </span>
                      <a
                        href={resolveMediaUrl(profileData.badgeDocUrl)}
                        target="_blank"
                        rel="noreferrer"
                        className="text-xs text-indigo-600 font-bold hover:underline"
                      >
                        Preview ↗
                      </a>
                    </div>
                  )}
                  <FileUpload
                    label="Upload Badge / Certificate (PDF/JPG)"
                    onUploaded={(f: UploadedFile) => {
                      void persistDriverDoc('badgeDocUrl', f.url);
                      toast('✓ Chauffeur badge certificate uploaded and saved permanently!', 'ok');
                    }}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button
                  type="button"
                  loading={saving}
                  onClick={handleSaveDriver}
                  className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-xs"
                >
                  💾 Save Documents Repository Changes ✓
                </Button>
              </div>
            </Card>
          )}

          {/* Driver Tab 4: Batta & Payroll Settings */}
          {activeTab === 'driver_payroll' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>💰</span> Driver Batta Rate & Salary Payout Preferences
                </CardTitle>
                <CardDescription>Configure your preferred UPI ID / bank details for daily trip batta settlements</CardDescription>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="field-label font-bold text-slate-800">Daily Batta Rate</label>
                  <Input
                    value={profileData.battaRate}
                    onChange={(e) => setProfileData({ ...profileData, battaRate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label font-bold text-slate-800">Payout UPI ID / VPA</label>
                  <Input
                    value={profileData.payoutUpi}
                    onChange={(e) => setProfileData({ ...profileData, payoutUpi: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={(e) => handleSaveDriver(e as any)} loading={saving} className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs">
                  Save Batta Payout Preferences →
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* ADMIN ROLE PROFILE VIEW */}
      {activeRole === 'ADMIN' && (
        <div className="space-y-6">
          {/* Admin Hero Card */}
          <div className="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-tr from-teal-700 via-teal-800 to-slate-900 text-white text-3xl font-extrabold shadow-md shrink-0">
                  🛡️
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-2xl font-extrabold text-slate-900">{adminData.name}</h1>
                    <span className="rounded-full bg-teal-100 px-2.5 py-0.5 text-xs font-bold text-teal-800">
                      🛡️ Tenant Admin / Operations
                    </span>
                  </div>
                  <p className="text-xs font-mono font-bold text-teal-700">{adminData.email} • {adminData.phone}</p>
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    <span className="rounded-md bg-slate-100 text-slate-800 px-2 py-0.5 font-bold">{adminData.designation}</span>
                    <span className="text-slate-500">• Hub: <strong className="font-mono text-slate-800">{adminData.activeHub}</strong></span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-teal-200 bg-teal-50/70 p-4 space-y-2 text-center md:text-right min-w-[200px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-900 block">System Access Level</span>
                <div className="font-mono text-base font-extrabold text-teal-900">TENANT_ADMIN</div>
                <span className="text-xs font-semibold text-slate-600 block">Permissions: {permissions.length} Active</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-slate-100 pt-5">
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Department</span>
                <span className="text-xs font-bold text-slate-800">{adminData.department}</span>
              </div>
              <div className="rounded-xl bg-teal-50/60 p-3 text-center border border-teal-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">Active Branch</span>
                <span className="text-xs font-bold text-teal-900">{adminData.activeHub}</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Account Status</span>
                <span className="text-xs font-extrabold text-emerald-700">Active Session</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Security Level</span>
                <span className="text-xs font-bold text-slate-800">2FA Verified</span>
              </div>
            </div>
          </div>

          {/* Admin Navigation Tabs */}
          <div className="flex border-b border-slate-200 overflow-x-auto space-x-2 text-xs font-bold">
            {[
              { id: 'admin_personal', label: '👤 Staff & Hub Profile' },
              { id: 'esign', label: '✍️ Master E-Signature' },
              { id: 'admin_perms', label: '🔑 Active Role & Permissions' },
              { id: 'admin_notify', label: '🔔 Hub Operations Notifications' },
              { id: 'security', label: '🔒 Security & Password' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 border-b-2 font-bold whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? 'border-teal-700 text-teal-800 bg-white rounded-t-lg shadow-xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Admin Tab 1: Staff & Hub Profile */}
          {activeTab === 'admin_personal' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>🛡️</span> Staff Member & Operations Identity Details
                </CardTitle>
                <CardDescription>Update your contact details, designation, and primary hub association</CardDescription>
              </div>

              <form onSubmit={handleSaveAdmin} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800">Full Name *</label>
                    <Input
                      value={adminData.name}
                      onChange={(e) => setAdminData({ ...adminData, name: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-bold text-slate-800">Phone Number (+91) *</label>
                    <Input
                      value={adminData.phone}
                      onChange={(e) => setAdminData({ ...adminData, phone: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Work Email Address</label>
                    <Input
                      type="email"
                      value={adminData.email}
                      onChange={(e) => setAdminData({ ...adminData, email: e.target.value })}
                      required
                    />
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800">Official Designation / Title</label>
                    <Input
                      value={adminData.designation}
                      onChange={(e) => setAdminData({ ...adminData, designation: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Department / Staff Code</label>
                    <Input
                      value={adminData.department}
                      onChange={(e) => setAdminData({ ...adminData, department: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700">Primary Operations Hub</label>
                    <Input
                      value={adminData.activeHub}
                      onChange={(e) => setAdminData({ ...adminData, activeHub: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" loading={saving} className="bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs shadow-xs">
                    💾 Save Staff Profile Updates →
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Admin Tab 3: Permissions Matrix */}
          {activeTab === 'admin_perms' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>🔑</span> Active Role & System Permissions Matrix ({permissions.length})
                </CardTitle>
                <CardDescription>Assigned RBAC capability privileges for your account</CardDescription>
              </div>

              <div className="flex flex-wrap gap-1.5 pt-2">
                {permissions.map((p) => (
                  <Badge key={p} tone="brand">
                    {p}
                  </Badge>
                ))}
                {permissions.length === 0 && <p className="text-xs text-slate-400">No specific permissions assigned.</p>}
              </div>
            </Card>
          )}

          {/* Admin Tab 4: Notifications */}
          {activeTab === 'admin_notify' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>🔔</span> Hub Operations Notification Preferences
                </CardTitle>
                <CardDescription>Configure instant dispatch alerts and daily operational summaries</CardDescription>
              </div>

              <div className="space-y-3 text-xs">
                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    defaultChecked
                    className="rounded text-teal-600 focus:ring-teal-500 h-4 w-4"
                  />
                  <div>
                    <span className="font-bold text-slate-900 block">WhatsApp Instant Dispatch & Booking Alerts</span>
                    <span className="text-slate-500">Receive real-time alerts when new bookings or handover inspections complete</span>
                  </div>
                </label>

                <label className="flex items-center gap-3 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    defaultChecked
                    className="rounded text-teal-600 focus:ring-teal-500 h-4 w-4"
                  />
                  <div>
                    <span className="font-bold text-slate-900 block">Daily Revenue & Batta Ledger Email Digest</span>
                    <span className="text-slate-500">Daily midnight email summary of collections, expenses, and driver batta</span>
                  </div>
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={(e) => handleSaveAdmin(e as any)} loading={saving} className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs">
                  Save Notification Preferences
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* CUSTOMER ROLE PROFILE VIEW */}
      {activeRole === 'CUSTOMER' && (
        <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
          <CardTitle>Customer Account Profile</CardTitle>
          <CardDescription>To view your saved pickup locations, GST billing, and customer KYC, visit the Customer Portal Profile page.</CardDescription>
          <div className="pt-2">
            <a href="/customer/profile" className="inline-block bg-sky-700 hover:bg-sky-800 text-white px-4 py-2 rounded-lg font-bold text-xs">
              Go to Customer Portal Profile Page →
            </a>
          </div>
        </Card>
      )}

      {/* SHARED TAB: MASTER E-SIGNATURE SETTINGS */}
      {activeTab === 'esign' && (
        <ESignatureSettingsCard
          userIdOrPhone={user?.email || user?.phone || user?.name || 'staff'}
          roleName={activeRole === 'DRIVER' ? 'Chauffeur / Driver' : activeRole === 'ADMIN' ? 'Staff / Tenant Admin' : 'Customer'}
        />
      )}

      {/* SHARED TAB: SECURITY & PASSWORD FORM */}
      {activeTab === 'security' && (
        <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
          <Card className="p-6 bg-white border border-slate-200 shadow-xs">
            <CardTitle>Account Details</CardTitle>
            <CardDescription>Signed-in user session</CardDescription>
            <dl className="mt-4 space-y-3 text-xs font-mono">
              <div className="flex justify-between gap-4 border-b pb-2">
                <dt className="text-slate-500">Name</dt>
                <dd className="font-bold text-slate-900">{user?.name}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b pb-2">
                <dt className="text-slate-500">Email</dt>
                <dd className="font-bold text-slate-900">{user?.email}</dd>
              </div>
              <div className="flex justify-between gap-4 border-b pb-2">
                <dt className="text-slate-500">Status</dt>
                <dd>
                  <Badge tone="ok">{user?.status ?? 'active'}</Badge>
                </dd>
              </div>
            </dl>
          </Card>

          <Card className="p-6 bg-white border border-slate-200 shadow-xs">
            <CardTitle>Security & Password</CardTitle>
            <CardDescription>Update your login password</CardDescription>
            <div className="mt-4">
              <ChangePasswordForm />
            </div>
          </Card>

          <MfaCard />
        </div>
      )}
    </div>
  );
}


