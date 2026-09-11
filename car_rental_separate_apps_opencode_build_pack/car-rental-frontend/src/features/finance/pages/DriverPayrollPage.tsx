import { useState, useEffect, useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/lib/api-client';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle, CardDescription } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { inr } from '@/lib/format';
import { downloadElementAsPdf } from '@/lib/pdf-utils';
import { useBranchStore } from '@/app/branch-store';
import { useAuthStore } from '@/app/store';

const STORAGE_KEY = 'wh-driver-payroll-records-v4';

const cleanPhone = (ph?: string) => (ph || '').replace(/\D/g, '').slice(-10);

export interface SalaryComponents {
  baseSalary: number;
  hra: number;
  chauffeurAllowance: number;
  performanceBonus: number;
  overtimeHours: number;
  overtimeRate: number;
  pfDeduction: number;
  esiDeduction: number;
  taxDeduction: number;
  advanceDeduction: number;
}

export interface PayrollConcern {
  id: string;
  category: string;
  message: string;
  status: 'Open' | 'Resolved';
  createdAt: string;
  adminResponse?: string;
  resolvedAt?: string;
}

export interface PayrollRecord {
  id: string;
  userId?: string;
  email?: string;
  employeeId: string;
  name: string;
  role: 'Chauffeur Driver' | 'Hub Manager' | 'Fleet Supervisor' | 'Accountant' | 'Tenant Admin' | 'Staff';
  phone: string;
  monthYear: string;
  components: SalaryComponents;
  status: 'Paid' | 'Processing' | 'Pending Approval';
  updatedAt: string;
  branchId?: string;
  city?: string;
  concern?: PayrollConcern;
}

export function DriverPayrollPage() {
  const toast = useToast();
  const { user } = useAuthStore();
  const { activeBranchId, activeBranchName, activeCity } = useBranchStore();

  const isDriverView = window.location.pathname.startsWith('/driver') || user?.role === 'DRIVER' || (user as any)?.isDriver;

  // Fetch real drivers & staff users from DB
  const { data: driversData } = useQuery({
    queryKey: ['admin', 'drivers', 'payroll'],
    queryFn: () => api<any>('/drivers?limit=100'),
  });

  const { data: usersData } = useQuery({
    queryKey: ['admin', 'users', 'payroll'],
    queryFn: () => api<any>('/users?limit=100'),
  });

  const [records, setRecords] = useState<PayrollRecord[]>(() => {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed) && parsed.length > 0) return parsed;
      }
    } catch {
      /* ignore */
    }
    return [];
  });

  // Combine fetched DB users & drivers into quick-select list for Admin
  const dbMembersList = useMemo(() => {
    const driversList = (Array.isArray(driversData) ? driversData : driversData?.data || driversData?.items || []).map((d: any) => ({
      id: d._id,
      name: d.name || 'Driver',
      phone: d.phone || '',
      email: d.email || '',
      role: 'Chauffeur Driver' as const,
      source: 'Driver DB',
    }));

    const usersList = (Array.isArray(usersData) ? usersData : usersData?.data || usersData?.items || []).map((u: any) => ({
      id: u._id,
      name: u.name || 'Staff Member',
      phone: u.phone || '',
      email: u.email || '',
      role: u.role === 'TENANT_ADMIN' ? ('Hub Manager' as const) : u.role === 'DRIVER' ? ('Chauffeur Driver' as const) : ('Fleet Supervisor' as const),
      source: 'Staff User DB',
    }));

    return [...driversList, ...usersList];
  }, [driversData, usersData]);

  // Auto-sync real DB drivers & users into local roster state
  useEffect(() => {
    if (dbMembersList.length > 0) {
      setRecords((prev) => {
        const updated = [...prev];
        dbMembersList.forEach((m, idx) => {
          const mPhoneClean = cleanPhone(m.phone);
          const mNameLower = m.name.toLowerCase().trim();
          const exists = updated.some(
            (r) =>
              (r.userId && String(r.userId) === String(m.id)) ||
              (mPhoneClean && cleanPhone(r.phone) === mPhoneClean) ||
              (mNameLower && r.name.toLowerCase().trim() === mNameLower)
          );

          if (!exists) {
            const isDriver = m.role === 'Chauffeur Driver';
            updated.push({
              id: `pay-db-${m.id || idx}`,
              userId: m.id,
              email: m.email,
              employeeId: isDriver ? `DRV-${String(m.id || 1001 + idx).slice(-4).toUpperCase()}` : `EMP-${String(m.id || 2001 + idx).slice(-4).toUpperCase()}`,
              name: m.name,
              role: m.role,
              phone: m.phone,
              monthYear: 'September 2026',
              components: {
                baseSalary: isDriver ? 22000 : 30000,
                hra: isDriver ? 4400 : 6000,
                chauffeurAllowance: isDriver ? 3500 : 0,
                performanceBonus: 2000,
                overtimeHours: isDriver ? 3 : 0,
                overtimeRate: 200,
                pfDeduction: isDriver ? 1800 : 2400,
                esiDeduction: 450,
                taxDeduction: 200,
                advanceDeduction: 0,
              },
              status: 'Paid',
              updatedAt: new Date().toISOString().split('T')[0],
            });
          }
        });
        return updated;
      });
    }
  }, [dbMembersList]);

  // Modals state
  const [viewModal, setViewModal] = useState<PayrollRecord | null>(null);
  const [editProfileModal, setEditProfileModal] = useState<PayrollRecord | null>(null);
  const [editModal, setEditModal] = useState<PayrollRecord | null>(null);
  const [updateMonthlyModal, setUpdateMonthlyModal] = useState<PayrollRecord | null>(null);
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [payslipModal, setPayslipModal] = useState<PayrollRecord | null>(null);

  // Concern system state
  const [raiseConcernModal, setRaiseConcernModal] = useState<PayrollRecord | null>(null);
  const [concernCategory, setConcernCategory] = useState('Overtime Hours Missing');
  const [concernMessage, setConcernMessage] = useState('');

  const [reviewConcernModal, setReviewConcernModal] = useState<PayrollRecord | null>(null);
  const [adminResponseText, setAdminResponseText] = useState('');

  const [activeDropdownId, setActiveDropdownId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  // New staff setup form state (Role dropdown removed per user request, derived automatically)
  const [newStaff, setNewStaff] = useState({
    selectedDbMemberId: '',
    name: '',
    role: 'Chauffeur Driver' as const,
    phone: '',
    baseSalary: 22000,
    hra: 4400,
  });

  useEffect(() => {
    const reloadFromStorage = () => {
      try {
        const raw = localStorage.getItem(STORAGE_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) setRecords(parsed);
        }
      } catch {
        /* ignore */
      }
    };

    const handleStorageChange = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY && e.newValue) {
        try {
          const parsed = JSON.parse(e.newValue);
          if (Array.isArray(parsed)) setRecords(parsed);
        } catch {
          /* ignore */
        }
      }
    };

    window.addEventListener('storage', handleStorageChange);
    window.addEventListener('focus', reloadFromStorage);
    return () => {
      window.removeEventListener('storage', handleStorageChange);
      window.removeEventListener('focus', reloadFromStorage);
    };
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(records));
    } catch {
      /* ignore */
    }
  }, [records]);

  const calcNetPay = (comp: SalaryComponents) => {
    const gross = comp.baseSalary + comp.hra + comp.chauffeurAllowance + comp.performanceBonus + comp.overtimeHours * comp.overtimeRate;
    const deductions = comp.pfDeduction + comp.esiDeduction + comp.taxDeduction + comp.advanceDeduction;
    return { gross, deductions, net: gross - deductions };
  };

  const updateRecordsState = (newRecords: PayrollRecord[]) => {
    setRecords(newRecords);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(newRecords));
      window.dispatchEvent(new Event('storage'));
    } catch {
      /* ignore */
    }
  };

  const handleUpdateComponents = () => {
    if (!editModal) return;
    const phoneClean = cleanPhone(editModal.phone);
    const nameClean = editModal.name.toLowerCase().trim();

    const updated = records.map((r) => {
      if (
        r.id === editModal.id ||
        (r.userId && editModal.userId && String(r.userId) === String(editModal.userId)) ||
        (phoneClean && cleanPhone(r.phone) === phoneClean) ||
        (nameClean && r.name.toLowerCase().trim() === nameClean)
      ) {
        return editModal;
      }
      return r;
    });
    updateRecordsState(updated);
    toast(`✓ Master salary components updated for ${editModal.name}!`, 'ok');
    setEditModal(null);
  };

  const handleUpdateProfile = () => {
    if (!editProfileModal) return;
    const phoneClean = cleanPhone(editProfileModal.phone);
    const updated = records.map((r) =>
      r.id === editProfileModal.id || (phoneClean && cleanPhone(r.phone) === phoneClean) ? editProfileModal : r
    );
    updateRecordsState(updated);
    toast(`✓ Employee profile updated for ${editProfileModal.name}!`, 'ok');
    setEditProfileModal(null);
  };

  const handleUpdateMonthlySalary = () => {
    if (!updateMonthlyModal) return;
    const phoneClean = cleanPhone(updateMonthlyModal.phone);
    const updated = records.map((r) =>
      r.id === updateMonthlyModal.id || (phoneClean && cleanPhone(r.phone) === phoneClean) ? updateMonthlyModal : r
    );
    updateRecordsState(updated);
    toast(`📅 Monthly salary & payout updated for ${updateMonthlyModal.name} (${updateMonthlyModal.monthYear})!`, 'ok');
    setUpdateMonthlyModal(null);
  };

  const handleDeleteStaff = (record: PayrollRecord) => {
    if (confirm(`Are you sure you want to remove ${record.name} from the payroll roster?`)) {
      const phoneClean = cleanPhone(record.phone);
      const updated = records.filter((r) => r.id !== record.id && (!phoneClean || cleanPhone(r.phone) !== phoneClean));
      updateRecordsState(updated);
      toast(`🗑️ ${record.name} removed from payroll roster.`, 'ok');
    }
  };

  const handleQuickSelectMember = (memberId: string) => {
    if (!memberId) return;
    const found = dbMembersList.find((m) => String(m.id) === memberId || m.name === memberId);
    if (found) {
      const isDriver = found.role === 'Chauffeur Driver';
      setNewStaff({
        selectedDbMemberId: String(found.id),
        name: found.name,
        role: found.role as any,
        phone: found.phone,
        baseSalary: isDriver ? 20000 : 30000,
        hra: isDriver ? 4000 : 6000,
      });
      toast(`Selected ${found.name} (${found.role}) from database.`, 'info');
    }
  };

  const handleAddStaff = () => {
    if (!newStaff.name || !newStaff.phone) {
      toast('Please enter staff name and phone number.', 'danger');
      return;
    }

    const selectedMember = dbMembersList.find((m) => String(m.id) === newStaff.selectedDbMemberId);
    const derivedRole = selectedMember ? selectedMember.role : newStaff.role || 'Chauffeur Driver';
    const isDriver = derivedRole === 'Chauffeur Driver';

    const newRecord: PayrollRecord = {
      id: `pay-${Date.now()}`,
      userId: selectedMember?.id,
      email: selectedMember?.email,
      employeeId: isDriver ? `DRV-${selectedMember?.id ? String(selectedMember.id).slice(-4).toUpperCase() : Math.floor(1000 + Math.random() * 9000)}` : `EMP-${Math.floor(1000 + Math.random() * 9000)}`,
      name: newStaff.name,
      role: derivedRole as any,
      phone: newStaff.phone,
      monthYear: 'September 2026',
      components: {
        baseSalary: Number(newStaff.baseSalary),
        hra: Number(newStaff.hra),
        chauffeurAllowance: isDriver ? 3500 : 0,
        performanceBonus: 1500,
        overtimeHours: 0,
        overtimeRate: 200,
        pfDeduction: isDriver ? 2400 : Math.round(Number(newStaff.baseSalary) * 0.12),
        esiDeduction: 450,
        taxDeduction: 200,
        advanceDeduction: 0,
      },
      status: 'Paid',
      updatedAt: new Date().toISOString().split('T')[0],
    };

    const phoneClean = cleanPhone(newStaff.phone);
    const nameClean = newStaff.name.toLowerCase().trim();

    // Deduplicate: replace existing records for this member/phone
    const filteredPrev = records.filter((r) => {
      if (selectedMember?.id && r.userId && String(r.userId) === String(selectedMember.id)) return false;
      if (phoneClean && cleanPhone(r.phone) === phoneClean) return false;
      if (nameClean && r.name.toLowerCase().trim() === nameClean) return false;
      return true;
    });

    const updated = [newRecord, ...filteredPrev];
    updateRecordsState(updated);

    toast(`🎉 Payroll record created for ${newStaff.name}! Synced to user dashboard.`, 'ok');
    setAddModalOpen(false);
    setNewStaff({ selectedDbMemberId: '', name: '', role: 'Chauffeur Driver', phone: '', baseSalary: 22000, hra: 4400 });
  };

  // Submit Payroll Concern by Driver / Employee
  const handleSubmitConcern = () => {
    if (!raiseConcernModal) return;
    if (!concernMessage) {
      toast('Please enter a message explaining your payroll discrepancy concern.', 'danger');
      return;
    }
    const updatedRecord: PayrollRecord = {
      ...raiseConcernModal,
      concern: {
        id: `con-${Date.now()}`,
        category: concernCategory,
        message: concernMessage,
        status: 'Open',
        createdAt: new Date().toISOString(),
      },
    };
    const updated = records.map((r) => (r.id === raiseConcernModal.id ? updatedRecord : r));
    updateRecordsState(updated);
    toast(`⚠️ Payroll concern submitted to Admin/HR!`, 'ok');
    setRaiseConcernModal(null);
    setConcernMessage('');
  };

  // Resolve Concern by Admin
  const handleResolveConcern = (resolve: boolean) => {
    if (!reviewConcernModal || !reviewConcernModal.concern) return;
    const updatedRecord: PayrollRecord = {
      ...reviewConcernModal,
      concern: {
        ...reviewConcernModal.concern,
        status: resolve ? 'Resolved' : 'Open',
        adminResponse: adminResponseText || (resolve ? 'Verified and approved adjustment.' : 'Under review.'),
        resolvedAt: resolve ? new Date().toISOString() : undefined,
      },
    };
    const updated = records.map((r) => (r.id === reviewConcernModal.id ? updatedRecord : r));
    updateRecordsState(updated);
    toast(resolve ? `✓ Concern resolved for ${reviewConcernModal.name}!` : `⚠️ Concern marked for review.`, 'ok');
    setReviewConcernModal(null);
    setAdminResponseText('');
  };

  const filteredRecords = useMemo(() => {
    return records.filter((r: any) => {
      if (search) {
        const q = search.toLowerCase();
        const matchesSearch =
          r.name.toLowerCase().includes(q) ||
          r.employeeId.toLowerCase().includes(q) ||
          r.phone.includes(q);
        if (!matchesSearch) return false;
      }
      if (activeBranchId !== 'all') {
        if (r.branchId) {
          if (r.branchId !== activeBranchId) return false;
        } else {
          const targetCity = activeCity.toLowerCase();
          const rCity = (r.city || '').toLowerCase();
          if (rCity && !rCity.includes(targetCity) && !targetCity.includes(rCity)) return false;
        }
      }
      return true;
    });
  }, [records, search, activeBranchId, activeCity]);

  // Robust matching for logged-in user dashboard
  const matchingUserRecords = useMemo(() => {
    const userPhoneDigits = cleanPhone(user?.phone);
    const userNameLower = (user?.name || '').toLowerCase().trim();
    const userEmailLower = (user?.email || '').toLowerCase().trim();
    const userIdStr = String(user?._id || '').toLowerCase().trim();

    return records.filter((r) => {
      const rPhoneDigits = cleanPhone(r.phone);
      const rNameLower = (r.name || '').toLowerCase().trim();
      const rEmailLower = (r.email || '').toLowerCase().trim();
      const rUserIdStr = String(r.userId || '').toLowerCase().trim();

      if (userIdStr && rUserIdStr && userIdStr === rUserIdStr) return true;
      if (userPhoneDigits && rPhoneDigits && userPhoneDigits === rPhoneDigits) return true;
      if (userEmailLower && rEmailLower && userEmailLower === rEmailLower) return true;
      if (userNameLower && rNameLower && (rNameLower.includes(userNameLower) || userNameLower.includes(rNameLower))) return true;

      return false;
    });
  }, [records, user]);

  const driverRecord = useMemo((): PayrollRecord => {
    if (matchingUserRecords.length > 0) return matchingUserRecords[0];

    const isDriverRole = user?.role === 'DRIVER' || (user as any)?.isDriver;
    return {
      id: `pay-driver-self`,
      userId: user?._id,
      email: user?.email,
      employeeId: isDriverRole ? `DRV-${(user?._id || '1001').slice(-4).toUpperCase()}` : `EMP-${(user?._id || '2001').slice(-4).toUpperCase()}`,
      name: user?.name || 'Chauffeur Driver',
      role: (isDriverRole ? 'Chauffeur Driver' : user?.role === 'TENANT_ADMIN' ? 'Hub Manager' : 'Fleet Supervisor') as any,
      phone: (user as any)?.phone || '+91 98765 43210',
      monthYear: 'September 2026',
      components: {
        baseSalary: isDriverRole ? 22000 : 32000,
        hra: isDriverRole ? 4400 : 6400,
        chauffeurAllowance: isDriverRole ? 3500 : 0,
        performanceBonus: 2000,
        overtimeHours: 2.5,
        overtimeRate: 150,
        pfDeduction: 1800,
        esiDeduction: 450,
        taxDeduction: 200,
        advanceDeduction: 0,
      },
      status: 'Paid' as const,
      updatedAt: new Date().toISOString().split('T')[0],
    };
  }, [matchingUserRecords, user]);

  const activeDisplayList = isDriverView
    ? matchingUserRecords.length > 0
      ? matchingUserRecords
      : [driverRecord]
    : filteredRecords;

  const totalMonthlyPayroll = activeDisplayList.reduce((sum, r) => sum + calcNetPay(r.components).net, 0);
  const totalAllowances = activeDisplayList.reduce((sum, r) => sum + r.components.chauffeurAllowance + r.components.overtimeHours * r.components.overtimeRate, 0);
  const totalDeductions = activeDisplayList.reduce((sum, r) => sum + r.components.pfDeduction + r.components.esiDeduction + r.components.taxDeduction, 0);
  const openConcernsCount = (isDriverView ? activeDisplayList : records).filter((r) => r.concern?.status === 'Open').length;

  return (
    <div className="space-y-6 pb-12 font-sans text-xs">
      <PageHeader
        title={isDriverView ? '💸 Driver & Staff Earnings Ledger' : '👨‍✈️ Admin Staff & Driver Payroll Management'}
        description={
          isDriverView
            ? `Personal salary earnings, daily food batta claims (₹300/day), night allowances (₹500/night), and trip payouts for ${user?.name || 'Staff'}`
            : `Configure staff salary structure and monthly pay components for all registered team members and drivers. [📍 Active Hub: ${activeBranchName}]`
        }
        actions={
          <div className="flex items-center gap-2">
            {isDriverView ? (
              <>
                <Button
                  onClick={() => setRaiseConcernModal(driverRecord)}
                  className="bg-amber-500 hover:bg-amber-600 text-slate-900 font-bold text-xs shadow-xs"
                >
                  ⚠️ Raise Payroll Concern
                </Button>
                <Button
                  onClick={() => setPayslipModal(driverRecord)}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs"
                >
                  📄 Download Monthly Payslip PDF
                </Button>
              </>
            ) : (
              <Button onClick={() => setAddModalOpen(true)} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs shadow-xs">
                ➕ Add Staff / Setup Initial Payroll
              </Button>
            )}
          </div>
        }
      />

      {/* Top Metrics Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-4 gap-4">
        <Card className="p-4 bg-emerald-50/60 border border-emerald-200 text-ink space-y-1">
          <span className="text-[10px] uppercase font-bold text-emerald-800">Total Monthly Net Payroll</span>
          <div className="text-2xl font-black text-emerald-700">{inr(totalMonthlyPayroll)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">
            {isDriverView ? `Active Records: ${activeDisplayList.length}` : `Roster Size: ${records.length} Active Employees`}
          </span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Chauffeur Driver Allowances</span>
          <div className="text-2xl font-black text-sky-700">{inr(totalAllowances)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Night stay & extra duty hours</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Statutory Deductions (PF/ESI)</span>
          <div className="text-2xl font-black text-purple-700">{inr(totalDeductions)}</div>
          <span className="text-[10px] text-slate-500 font-medium block">Employee Provident & Health Fund</span>
        </Card>

        <Card className="p-4 bg-white border border-slate-200 space-y-1">
          <span className="text-[10px] uppercase font-bold text-slate-500">Payroll Concerns & Disputes</span>
          <div className="text-2xl font-black text-amber-600">{openConcernsCount} Open</div>
          <span className="text-[10px] text-amber-700 font-bold block">
            {openConcernsCount > 0 ? '⚠️ Action Required by Admin' : '✓ All Concerns Resolved'}
          </span>
        </Card>
      </div>

      {/* Payroll Roster / Driver Earnings Table */}
      <Card className="p-6 space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b pb-4">
          <div>
            <CardTitle>
              {isDriverView
                ? '💸 My Monthly Earnings & Allowance Ledger — September 2026'
                : '📋 Staff & Driver Payroll Roster — September 2026'}
            </CardTitle>
            <CardDescription>
              {isDriverView
                ? 'Itemized breakdown of monthly base salary, daily food batta claims (₹300/day), night stay allowances (₹500/night), and trip bonuses'
                : 'Click "Edit Salary Components" to adjust monthly earnings, overtime & deductions for all staff & drivers'}
            </CardDescription>
          </div>

          {!isDriverView && (
            <div className="w-full sm:w-72">
              <Input
                type="text"
                placeholder="Search by name, EMP ID or phone..."
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="bg-white font-semibold"
              />
            </div>
          )}
        </div>

        {(() => {
          const listToDisplay = isDriverView
            ? matchingUserRecords.length > 0
              ? matchingUserRecords
              : [driverRecord]
            : filteredRecords;

          const finalList = listToDisplay.length > 0 ? listToDisplay : isDriverView ? [driverRecord] : [];

          if (finalList.length === 0) {
            return (
              <div className="p-8 text-center space-y-2 text-slate-500">
                <span className="text-3xl block">👨‍✈️</span>
                <p className="font-bold text-slate-800 text-sm">No Employees in Payroll Roster</p>
                <p className="text-xs text-slate-400">Add staff members or drivers to configure their monthly salary components.</p>
                <Button onClick={() => setAddModalOpen(true)} className="mt-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
                  ➕ Add Staff / Driver
                </Button>
              </div>
            );
          }

          return (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs border-collapse">
                <thead>
                  <tr className="bg-slate-100 text-slate-700 font-bold uppercase tracking-wider border-b">
                    <th className="p-3">Emp ID</th>
                    <th className="p-3">Staff / Driver Name</th>
                    <th className="p-3">Designation Role</th>
                    <th className="p-3">Base Salary</th>
                    <th className="p-3">Allowances & OT</th>
                    <th className="p-3">Total Deductions</th>
                    <th className="p-3">Net Payable Salary</th>
                    <th className="p-3">Status & Concerns</th>
                    <th className="p-3 text-center">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 font-medium">
                  {finalList.map((r) => {
                    const { gross, deductions, net } = calcNetPay(r.components);
                    const extraAllowances =
                      r.components.chauffeurAllowance +
                      r.components.performanceBonus +
                      r.components.overtimeHours * r.components.overtimeRate;
                    return (
                      <tr key={r.id} className="hover:bg-slate-50 transition">
                        <td className="p-3 font-mono font-bold text-slate-800">{r.employeeId}</td>
                        <td className="p-3">
                          <div className="font-bold text-slate-900">{r.name}</div>
                          <div className="text-[10px] text-slate-500 font-mono">{r.phone}</div>
                        </td>
                        <td className="p-3">
                          <span className="px-2 py-0.5 rounded-full font-bold text-[10px] bg-slate-100 text-slate-800 border border-slate-200">
                            {r.role}
                          </span>
                        </td>
                        <td className="p-3 font-bold text-slate-800">{inr(r.components.baseSalary)}</td>
                        <td className="p-3 text-emerald-700 font-bold">
                          +{inr(extraAllowances)}
                          {r.components.overtimeHours > 0 && (
                            <span className="block text-[9px] text-slate-500">({r.components.overtimeHours} hrs OT)</span>
                          )}
                        </td>
                        <td className="p-3 text-red-600 font-bold">-{inr(deductions)}</td>
                        <td className="p-3 font-black text-slate-900 text-sm">{inr(net)}</td>
                        <td className="p-3 space-y-1">
                          <div>
                            {r.status === 'Paid' ? (
                              <Badge tone="ok">✓ Paid</Badge>
                            ) : r.status === 'Processing' ? (
                              <Badge tone="warn">⏳ Processing</Badge>
                            ) : (
                              <Badge tone="neutral">🕒 Pending</Badge>
                            )}
                          </div>
                          {r.concern && (
                            <div>
                              {r.concern.status === 'Open' ? (
                                <span className="inline-block bg-amber-100 text-amber-900 font-bold px-1.5 py-0.5 rounded text-[9px] border border-amber-300">
                                  ⚠️ Concern Open: {r.concern.category}
                                </span>
                              ) : (
                                <span className="inline-block bg-emerald-100 text-emerald-800 font-bold px-1.5 py-0.5 rounded text-[9px] border border-emerald-200">
                                  ✓ Concern Resolved
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                        <td className="p-3 text-center relative">
                          <div className="inline-block text-left">
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                setActiveDropdownId(activeDropdownId === r.id ? null : r.id);
                              }}
                              className="px-3 py-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-800 font-bold text-xs inline-flex items-center gap-1.5 shadow-2xs transition-all"
                            >
                              <span>Actions</span>
                              <span className="text-[10px] text-slate-500">▼</span>
                            </button>

                            {activeDropdownId === r.id && (
                              <>
                                <div
                                  className="fixed inset-0 z-30"
                                  onClick={() => setActiveDropdownId(null)}
                                />
                                <div className="absolute right-0 mt-1 w-48 rounded-xl bg-white border border-slate-200 shadow-xl z-40 py-1.5 text-xs font-semibold text-slate-800 animate-in fade-in zoom-in-95">
                                  <button
                                    onClick={() => {
                                      setViewModal(r);
                                      setActiveDropdownId(null);
                                    }}
                                    className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2"
                                  >
                                    <span>👁️</span> View Profile & Breakdown
                                  </button>

                                  <button
                                    onClick={() => {
                                      setPayslipModal(r);
                                      setActiveDropdownId(null);
                                    }}
                                    className="w-full px-3.5 py-2 text-left hover:bg-slate-50 text-emerald-700 flex items-center gap-2"
                                  >
                                    <span>📄</span> Download Payslip PDF
                                  </button>

                                  {isDriverView ? (
                                    <button
                                      onClick={() => {
                                        setRaiseConcernModal(r);
                                        setActiveDropdownId(null);
                                      }}
                                      className="w-full px-3.5 py-2 text-left hover:bg-amber-50 text-amber-900 border-t border-slate-100 flex items-center gap-2 font-bold"
                                    >
                                      <span>⚠️</span> Raise Discrepancy Concern
                                    </button>
                                  ) : (
                                    <>
                                      <div className="my-1 border-t border-slate-100" />
                                      <button
                                        onClick={() => {
                                          setEditProfileModal(r);
                                          setActiveDropdownId(null);
                                        }}
                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 text-sky-800 flex items-center gap-2"
                                      >
                                        <span>✏️</span> Edit Staff Profile
                                      </button>
                                      <button
                                        onClick={() => {
                                          setEditModal(r);
                                          setActiveDropdownId(null);
                                        }}
                                        className="w-full px-3.5 py-2 text-left hover:bg-slate-50 flex items-center gap-2"
                                      >
                                        <span>⚙️</span> Edit Salary Structure
                                      </button>
                                      <button
                                        onClick={() => {
                                          setUpdateMonthlyModal(r);
                                          setActiveDropdownId(null);
                                        }}
                                        className="w-full px-3.5 py-2 text-left hover:bg-amber-50 text-amber-900 flex items-center gap-2 font-bold"
                                      >
                                        <span>📅</span> Monthly Payout
                                      </button>
                                      {r.concern && (
                                        <button
                                          onClick={() => {
                                            setReviewConcernModal(r);
                                            setActiveDropdownId(null);
                                          }}
                                          className="w-full px-3.5 py-2 text-left hover:bg-purple-50 text-purple-900 flex items-center gap-2 font-bold"
                                        >
                                          <span>💬</span> Review Concern
                                        </button>
                                      )}
                                      <button
                                        onClick={() => {
                                          handleDeleteStaff(r);
                                          setActiveDropdownId(null);
                                        }}
                                        className="w-full px-3.5 py-2 text-left hover:bg-rose-50 text-rose-700 border-t border-slate-100 flex items-center gap-2 font-bold"
                                      >
                                        <span>🗑️</span> Remove Staff
                                      </button>
                                    </>
                                  )}
                                </div>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        })()}
      </Card>

      {/* MODAL 0: View Details & Salary Breakdown */}
      {viewModal && (
        <div
          onClick={() => setViewModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <span className="text-[10px] font-bold text-slate-600 uppercase tracking-wider bg-slate-100 px-2 py-0.5 rounded-full">
                  STAFF PAYROLL PROFILE DETAILS
                </span>
                <h3 className="text-lg font-extrabold text-slate-900 mt-1">
                  {viewModal.name} ({viewModal.employeeId})
                </h3>
              </div>
              <button onClick={() => setViewModal(null)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="grid grid-cols-2 gap-2 p-3 bg-slate-50 rounded-xl font-medium">
                <div><span className="text-slate-500 font-bold">Designation Role:</span> {viewModal.role}</div>
                <div><span className="text-slate-500 font-bold">Phone:</span> {viewModal.phone}</div>
                <div><span className="text-slate-500 font-bold">Payroll Month:</span> {viewModal.monthYear}</div>
                <div>
                  <span className="text-slate-500 font-bold">Status: </span>
                  <Badge tone={viewModal.status === 'Paid' ? 'ok' : 'warn'}>{viewModal.status}</Badge>
                </div>
              </div>

              {viewModal.concern && (
                <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
                  <span className="font-extrabold text-amber-900 text-xs block">⚠️ Payroll Concern Status:</span>
                  <p className="font-bold text-amber-800 text-xs">[{viewModal.concern.category}] "{viewModal.concern.message}"</p>
                  {viewModal.concern.adminResponse && (
                    <p className="text-emerald-800 font-bold text-xs bg-emerald-50 p-2 rounded border border-emerald-200 mt-1">
                      ✓ Admin Response: {viewModal.concern.adminResponse}
                    </p>
                  )}
                </div>
              )}

              <div className="border border-slate-200 rounded-xl p-4 space-y-2">
                <h4 className="font-extrabold text-slate-900 text-xs">Component Breakdown</h4>
                <div className="flex justify-between py-1 border-b">
                  <span>Base Monthly Salary:</span>
                  <span className="font-bold">{inr(viewModal.components.baseSalary)}</span>
                </div>
                <div className="flex justify-between py-1 border-b text-emerald-700">
                  <span>House Rent Allowance (HRA):</span>
                  <span className="font-bold">+{inr(viewModal.components.hra)}</span>
                </div>
                <div className="flex justify-between py-1 border-b text-emerald-700">
                  <span>Chauffeur / Night Allowance:</span>
                  <span className="font-bold">+{inr(viewModal.components.chauffeurAllowance)}</span>
                </div>
                <div className="flex justify-between py-1 border-b text-emerald-700">
                  <span>Performance Bonus:</span>
                  <span className="font-bold">+{inr(viewModal.components.performanceBonus)}</span>
                </div>
                <div className="flex justify-between py-1 border-b text-emerald-700">
                  <span>Overtime Pay ({viewModal.components.overtimeHours} hrs @ {viewModal.components.overtimeRate}/hr):</span>
                  <span className="font-bold">+{inr(viewModal.components.overtimeHours * viewModal.components.overtimeRate)}</span>
                </div>
                <div className="flex justify-between py-1 border-b text-rose-600">
                  <span>Statutory Deductions (PF + ESI + TDS):</span>
                  <span className="font-bold">-{inr(viewModal.components.pfDeduction + viewModal.components.esiDeduction + viewModal.components.taxDeduction)}</span>
                </div>
                <div className="flex justify-between py-1 text-rose-600 font-medium">
                  <span>Salary Loan Advance Deduction:</span>
                  <span className="font-bold">-{inr(viewModal.components.advanceDeduction)}</span>
                </div>
                <div className="flex justify-between pt-3 border-t text-sm font-black text-slate-900">
                  <span>Net Payable Salary:</span>
                  <span className="text-emerald-700 font-mono text-base">{inr(calcNetPay(viewModal.components).net)}</span>
                </div>
              </div>
            </div>

            <div className="flex justify-end pt-2">
              <Button onClick={() => setViewModal(null)} className="bg-slate-900 text-white font-bold text-xs">
                Close Profile
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Raise Payroll Concern (Driver / Employee) */}
      {raiseConcernModal && (
        <div
          onClick={() => setRaiseConcernModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">⚠️ Raise Payroll Concern / Discrepancy</h3>
              <button onClick={() => setRaiseConcernModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Concern Category</label>
                <select
                  value={concernCategory}
                  onChange={(e) => setConcernCategory(e.target.value)}
                  className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                >
                  <option value="Overtime Hours Missing">Overtime Hours Missing</option>
                  <option value="Food Batta Claim Pending">Food Batta Claim Pending</option>
                  <option value="Night Stay Allowance Incorrect">Night Stay Allowance Incorrect</option>
                  <option value="Tax Deduction Discrepancy">Tax Deduction Discrepancy</option>
                  <option value="Salary Payout Delayed">Salary Payout Delayed</option>
                  <option value="Other Discrepancy">Other Discrepancy</option>
                </select>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Detailed Description of Discrepancy</label>
                <textarea
                  rows={4}
                  placeholder="e.g. Completed 6 hours overtime on Sept 4th trip, but only 2.5 hours reflected in this ledger..."
                  value={concernMessage}
                  onChange={(e) => setConcernMessage(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 font-bold bg-white text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setRaiseConcernModal(null)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleSubmitConcern} className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs">
                Submit Concern to Admin ✓
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL: Review Concern (Admin) */}
      {reviewConcernModal && reviewConcernModal.concern && (
        <div
          onClick={() => setReviewConcernModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">💬 Review Employee Payroll Concern</h3>
              <button onClick={() => setReviewConcernModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">✕</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl space-y-1">
                <span className="font-bold text-amber-900 block">{reviewConcernModal.name} ({reviewConcernModal.role})</span>
                <span className="text-[10px] text-amber-700 block">Category: {reviewConcernModal.concern.category}</span>
                <p className="font-semibold text-slate-900 mt-2 bg-white p-2 rounded border border-amber-200">
                  "{reviewConcernModal.concern.message}"
                </p>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Admin Resolution Note / Response</label>
                <textarea
                  rows={3}
                  placeholder="e.g. Verified trip log. Added ₹500 overtime adjustment into monthly salary."
                  value={adminResponseText}
                  onChange={(e) => setAdminResponseText(e.target.value)}
                  className="w-full rounded-lg border border-slate-300 p-2 font-bold bg-white text-xs"
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => handleResolveConcern(false)} className="font-bold text-xs">
                Keep Open
              </Button>
              <Button onClick={() => handleResolveConcern(true)} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
                ✓ Mark Concern as Resolved
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 0B: Edit Profile Info */}
      {editProfileModal && (
        <div
          onClick={() => setEditProfileModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-lg font-extrabold text-slate-900">Edit Profile — {editProfileModal.employeeId}</h3>
              <button onClick={() => setEditProfileModal(null)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Full Name</label>
                <Input
                  type="text"
                  value={editProfileModal.name}
                  onChange={(e) => setEditProfileModal({ ...editProfileModal, name: e.target.value })}
                  className="bg-white font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Phone Number (+91)</label>
                <PhoneInput
                  value={editProfileModal.phone}
                  onChange={(e) => setEditProfileModal({ ...editProfileModal, phone: e.target.value })}
                />
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setEditProfileModal(null)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleUpdateProfile} className="bg-sky-600 hover:bg-sky-700 text-white font-bold text-xs">
                Save Profile Changes
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 0C: Update Monthly Salary & Payout for Month */}
      {updateMonthlyModal && (
        <div
          onClick={() => setUpdateMonthlyModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <span className="text-[10px] font-bold text-amber-800 uppercase tracking-wider bg-amber-100 px-2 py-0.5 rounded-full">
                  UPDATE MONTHLY SALARY PAYOUT
                </span>
                <h3 className="text-lg font-extrabold text-slate-900 mt-1">
                  {updateMonthlyModal.name} ({updateMonthlyModal.employeeId})
                </h3>
              </div>
              <button onClick={() => setUpdateMonthlyModal(null)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">✕</button>
            </div>

            <div className="space-y-3 text-xs">
              <div className="space-y-1">
                <label className="font-bold text-slate-700">Target Month & Year</label>
                <select
                  value={updateMonthlyModal.monthYear}
                  onChange={(e) => setUpdateMonthlyModal({ ...updateMonthlyModal, monthYear: e.target.value })}
                  className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                >
                  <option value="September 2026">September 2026</option>
                  <option value="October 2026">October 2026</option>
                  <option value="November 2026">November 2026</option>
                  <option value="December 2026">December 2026</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">This Month Base Salary (₹)</label>
                  <Input
                    type="number"
                    value={updateMonthlyModal.components.baseSalary}
                    onChange={(e) =>
                      setUpdateMonthlyModal({
                        ...updateMonthlyModal,
                        components: { ...updateMonthlyModal.components, baseSalary: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">This Month Overtime Hours</label>
                  <Input
                    type="number"
                    value={updateMonthlyModal.components.overtimeHours}
                    onChange={(e) =>
                      setUpdateMonthlyModal({
                        ...updateMonthlyModal,
                        components: { ...updateMonthlyModal.components, overtimeHours: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Performance Bonus (₹)</label>
                  <Input
                    type="number"
                    value={updateMonthlyModal.components.performanceBonus}
                    onChange={(e) =>
                      setUpdateMonthlyModal({
                        ...updateMonthlyModal,
                        components: { ...updateMonthlyModal.components, performanceBonus: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold text-emerald-700"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Advance Salary Deduction (₹)</label>
                  <Input
                    type="number"
                    value={updateMonthlyModal.components.advanceDeduction}
                    onChange={(e) =>
                      setUpdateMonthlyModal({
                        ...updateMonthlyModal,
                        components: { ...updateMonthlyModal.components, advanceDeduction: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold text-rose-600"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Monthly Payout Status</label>
                <select
                  value={updateMonthlyModal.status}
                  onChange={(e) => setUpdateMonthlyModal({ ...updateMonthlyModal, status: e.target.value as any })}
                  className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                >
                  <option value="Paid">✓ Paid</option>
                  <option value="Processing">⏳ Processing</option>
                  <option value="Pending Approval">🕒 Pending Approval</option>
                </select>
              </div>

              <div className="p-3 bg-amber-50 rounded-xl border border-amber-200 font-bold text-amber-900 flex justify-between items-center">
                <span>Calculated Net Salary:</span>
                <span className="text-base font-mono font-black">{inr(calcNetPay(updateMonthlyModal.components).net)}</span>
              </div>
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <Button variant="secondary" onClick={() => setUpdateMonthlyModal(null)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleUpdateMonthlySalary} className="bg-amber-600 hover:bg-amber-700 text-white font-bold text-xs">
                ✓ Update Monthly Salary & Payout
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 1: Edit Monthly Salary & Components */}
      {editModal && (
        <div
          onClick={() => setEditModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <span className="text-[10px] font-bold text-sky-800 uppercase tracking-wider bg-sky-100 px-2 py-0.5 rounded-full">
                  MONTHLY PAYROLL COMPONENT EDITOR
                </span>
                <h3 className="text-lg font-extrabold text-slate-900 mt-1">
                  Update Salary Components for {editModal.name} ({editModal.employeeId})
                </h3>
              </div>
              <button onClick={() => setEditModal(null)} className="text-slate-400 hover:text-slate-600 font-bold text-lg">
                ✕
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              {/* Earnings Section */}
              <div className="rounded-xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3">
                <span className="font-extrabold text-emerald-900 uppercase tracking-wider text-[11px] block">
                  🟢 MONTHLY EARNINGS & ALLOWANCES
                </span>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Base Monthly Salary (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.baseSalary}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, baseSalary: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">House Rent Allowance - HRA (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.hra}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, hra: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Chauffeur & Night Duty Allowance (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.chauffeurAllowance}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, chauffeurAllowance: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Performance Bonus (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.performanceBonus}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, performanceBonus: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className="font-bold text-slate-700">Overtime (Hrs)</label>
                    <Input
                      type="number"
                      value={editModal.components.overtimeHours}
                      onChange={(e) =>
                        setEditModal({
                          ...editModal,
                          components: { ...editModal.components, overtimeHours: Number(e.target.value) },
                        })
                      }
                      className="bg-white font-bold"
                    />
                  </div>
                  <div>
                    <label className="font-bold text-slate-700">OT Rate (₹/Hr)</label>
                    <Input
                      type="number"
                      value={editModal.components.overtimeRate}
                      onChange={(e) =>
                        setEditModal({
                          ...editModal,
                          components: { ...editModal.components, overtimeRate: Number(e.target.value) },
                        })
                      }
                      className="bg-white font-bold"
                    />
                  </div>
                </div>
              </div>

              {/* Deductions Section */}
              <div className="rounded-xl border border-red-200 bg-red-50/40 p-4 space-y-3">
                <span className="font-extrabold text-red-900 uppercase tracking-wider text-[11px] block">
                  🔴 STATUTORY & LOAN DEDUCTIONS
                </span>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Provident Fund - PF (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.pfDeduction}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, pfDeduction: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">ESI Insurance Premium (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.esiDeduction}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, esiDeduction: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Professional Tax (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.taxDeduction}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, taxDeduction: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Salary Advance Repayment (₹)</label>
                  <Input
                    type="number"
                    value={editModal.components.advanceDeduction}
                    onChange={(e) =>
                      setEditModal({
                        ...editModal,
                        components: { ...editModal.components, advanceDeduction: Number(e.target.value) },
                      })
                    }
                    className="bg-white font-bold"
                  />
                </div>

                <div className="space-y-1">
                  <label className="font-bold text-slate-700">Payment Status</label>
                  <select
                    value={editModal.status}
                    onChange={(e) => setEditModal({ ...editModal, status: e.target.value as any })}
                    className="form-input w-full rounded-lg border border-slate-300 p-2 font-bold bg-white"
                  >
                    <option value="Paid">Paid</option>
                    <option value="Processing">Processing</option>
                    <option value="Pending Approval">Pending Approval</option>
                  </select>
                </div>
              </div>
            </div>

            {/* Calculated Net Payable Bar */}
            {(() => {
              const { gross, deductions, net } = calcNetPay(editModal.components);
              return (
                <div className="bg-slate-900 p-4 rounded-xl text-white flex flex-col sm:flex-row sm:items-center justify-between gap-3 font-mono">
                  <div>
                    <span className="text-[10px] text-slate-400 block font-bold">GROSS EARNINGS: {inr(gross)}</span>
                    <span className="text-[10px] text-red-400 block font-bold">DEDUCTIONS: -{inr(deductions)}</span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-emerald-400 block uppercase font-bold">NET SALARY PAYABLE</span>
                    <span className="text-xl font-black text-emerald-400">{inr(net)}</span>
                  </div>
                </div>
              );
            })()}

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setEditModal(null)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleUpdateComponents} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
                Save & Update Payroll Components ✓
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 2: Add New Staff Member with Database Member Selector */}
      {addModalOpen && (
        <div
          onClick={() => setAddModalOpen(false)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <h3 className="text-base font-extrabold text-slate-900">➕ Add Staff / Setup Initial Payroll</h3>
              <button onClick={() => setAddModalOpen(false)} className="text-slate-400 hover:text-slate-600 font-bold">
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs">
              {dbMembersList.length > 0 && (
                <div className="p-3 bg-sky-50 rounded-xl border border-sky-200 space-y-1">
                  <label className="font-extrabold text-sky-900 block text-[11px]">
                    ⚡ Quick-Select Registered Staff or Driver from Database
                  </label>
                  <select
                    value={newStaff.selectedDbMemberId}
                    onChange={(e) => handleQuickSelectMember(e.target.value)}
                    className="form-input w-full rounded-lg border border-sky-300 p-2 font-bold bg-white text-slate-900"
                  >
                    <option value="">-- Choose Registered Staff/Driver --</option>
                    {dbMembersList.map((m) => (
                      <option key={String(m.id)} value={String(m.id)}>
                        {m.name} ({m.role}) — {m.phone}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Full Name</label>
                <Input
                  type="text"
                  placeholder="e.g. Ramesh Chandra"
                  value={newStaff.name}
                  onChange={(e) => setNewStaff({ ...newStaff, name: e.target.value })}
                  className="bg-white font-bold"
                />
              </div>

              <div className="space-y-1">
                <label className="font-bold text-slate-700">Mobile Phone (+91)</label>
                <PhoneInput
                  value={newStaff.phone}
                  onChange={(e) => setNewStaff({ ...newStaff, phone: e.target.value })}
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="font-bold text-slate-700">Base Salary (₹)</label>
                  <Input
                    type="number"
                    value={newStaff.baseSalary}
                    onChange={(e) => setNewStaff({ ...newStaff, baseSalary: Number(e.target.value) })}
                    className="bg-white font-bold"
                  />
                </div>
                <div>
                  <label className="font-bold text-slate-700">HRA Allowance (₹)</label>
                  <Input
                    type="number"
                    value={newStaff.hra}
                    onChange={(e) => setNewStaff({ ...newStaff, hra: Number(e.target.value) })}
                    className="bg-white font-bold"
                  />
                </div>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <Button variant="secondary" onClick={() => setAddModalOpen(false)} className="font-bold text-xs">
                Cancel
              </Button>
              <Button onClick={handleAddStaff} className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs">
                Initialize Payroll Record ✓
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* MODAL 3: Paystub / Payslip Generator */}
      {payslipModal && (
        <div
          onClick={() => setPayslipModal(null)}
          className="fixed inset-0 z-50 overflow-y-auto bg-slate-900/60 backdrop-blur-xs p-4 flex items-center justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl border border-slate-200 text-slate-900"
          >
            <div className="flex justify-between items-center border-b pb-3">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">📄 Official Monthly Payslip / Paystub</h3>
                <p className="text-[11px] text-slate-500">Employee ID: {payslipModal.employeeId}</p>
              </div>
              <button onClick={() => setPayslipModal(null)} className="text-slate-400 hover:text-slate-600 font-bold">
                ✕
              </button>
            </div>

            <div id="payslip-container" className="p-6 bg-slate-50 rounded-xl border border-slate-200 text-xs space-y-4 font-sans">
              <div className="flex justify-between items-start border-b pb-3">
                <div>
                  <h4 className="font-black text-slate-900 text-sm uppercase">Antigravity Fleet Services Ltd</h4>
                  <p className="text-[10px] text-slate-500">Corporate HQ, Tech City | Salary Slip for {payslipModal.monthYear}</p>
                </div>
                <div className="text-right font-mono">
                  <span className="font-bold text-slate-800">{payslipModal.employeeId}</span>
                  <span className="block text-[10px] text-emerald-700 font-bold">STATUS: {payslipModal.status}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 bg-white p-3 rounded-lg border">
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block">EMPLOYEE NAME</span>
                  <span className="font-extrabold text-slate-900">{payslipModal.name}</span>
                </div>
                <div>
                  <span className="text-[10px] text-slate-400 font-bold block">DESIGNATION ROLE</span>
                  <span className="font-extrabold text-slate-900">{payslipModal.role}</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-1 bg-white p-3 rounded-lg border">
                  <span className="font-bold text-emerald-800 text-[10px] block border-b pb-1">EARNINGS</span>
                  <div className="flex justify-between"><span>Base Salary:</span><strong>{inr(payslipModal.components.baseSalary)}</strong></div>
                  <div className="flex justify-between"><span>HRA:</span><strong>{inr(payslipModal.components.hra)}</strong></div>
                  <div className="flex justify-between"><span>Chauffeur Allow:</span><strong>{inr(payslipModal.components.chauffeurAllowance)}</strong></div>
                  <div className="flex justify-between"><span>Bonus:</span><strong>{inr(payslipModal.components.performanceBonus)}</strong></div>
                  <div className="flex justify-between"><span>Overtime Pay:</span><strong>{inr(payslipModal.components.overtimeHours * payslipModal.components.overtimeRate)}</strong></div>
                </div>

                <div className="space-y-1 bg-white p-3 rounded-lg border">
                  <span className="font-bold text-red-800 text-[10px] block border-b pb-1">DEDUCTIONS</span>
                  <div className="flex justify-between"><span>Provident Fund (PF):</span><strong>{inr(payslipModal.components.pfDeduction)}</strong></div>
                  <div className="flex justify-between"><span>ESI Health:</span><strong>{inr(payslipModal.components.esiDeduction)}</strong></div>
                  <div className="flex justify-between"><span>Prof Tax:</span><strong>{inr(payslipModal.components.taxDeduction)}</strong></div>
                  <div className="flex justify-between"><span>Loan Advance:</span><strong>{inr(payslipModal.components.advanceDeduction)}</strong></div>
                </div>
              </div>

              {(() => {
                const { gross, deductions, net } = calcNetPay(payslipModal.components);
                return (
                  <div className="bg-slate-900 text-white p-3.5 rounded-lg flex justify-between items-center font-mono">
                    <span>NET PAYABLE SALARY:</span>
                    <span className="text-lg font-black text-emerald-400">{inr(net)}</span>
                  </div>
                );
              })()}
            </div>

            <div className="flex justify-between items-center pt-2 border-t">
              <Button variant="secondary" onClick={() => setPayslipModal(null)} className="font-bold text-xs">
                Close Preview
              </Button>
              <Button
                onClick={() => downloadElementAsPdf('payslip-container', `Payslip_${payslipModal.employeeId}.pdf`, 'Salary Slip')}
                className="bg-slate-900 text-white font-bold text-xs"
              >
                📥 Download PDF Payslip
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
