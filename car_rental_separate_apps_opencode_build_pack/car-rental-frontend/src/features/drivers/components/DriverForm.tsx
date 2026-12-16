import { useState } from 'react';
import { useEffect } from 'react';
import { useForm, Controller } from 'react-hook-form';
import { z } from 'zod';
import { zodResolver } from '@/lib/zod-resolver';
import { useCreateDriver, useUpdateDriver } from '@/features/drivers/hooks/useDrivers';
import { useBranchStore } from '@/app/branch-store';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { PhoneInput } from '@/shared/components/ui/PhoneInput';
import { DatePicker } from '@/shared/components/ui/DatePicker';
import { Select } from '@/shared/components/ui/Select';
import { phoneSchema, emailRegex, optionalNumber } from '@/shared/utils/validation';
import { useToast } from '@/shared/components/feedback/Toast';
import type { Driver } from '@/features/drivers/types';

// Phase 5 harden: Aadhaar strict 12 digits (spaces/dashes stripped), IFSC ABCD0XXXXXX.
const aadhaarSchema = z
  .string()
  .optional()
  .refine((v) => !v || /^\d{12}$/.test(v.replace(/[\s-]/g, '')), {
    message: 'Aadhaar must be exactly 12 digits',
  });
const ifscSchema = z
  .string()
  .optional()
  .refine((v) => !v || /^[A-Z]{4}0[A-Z0-9]{6}$/.test(v.trim().toUpperCase()), {
    message: 'Invalid IFSC (e.g. HDFC0000123)',
  });
// Phase 5 harden: driver must be ≥ 18 years old.
const adultDobSchema = z
  .string()
  .optional()
  .refine(
    (v) => {
      if (!v) return true;
      const d = new Date(v);
      if (isNaN(d.getTime())) return false;
      const eighteenth = new Date();
      eighteenth.setFullYear(eighteenth.getFullYear() - 18);
      return d <= eighteenth;
    },
    { message: 'Driver must be at least 18 years old' },
  );
// Phase 5 harden: licence expiry must be in the future.
const futureExpirySchema = z
  .string()
  .optional()
  .refine(
    (v) => {
      if (!v) return true;
      const d = new Date(v);
      return !isNaN(d.getTime()) && d > new Date();
    },
    { message: 'License expiry must be in the future' },
  );

const driverSchema = z.object({
  name: z.string().min(2, 'Full name is required (min 2 chars)'),
  phone: phoneSchema,
  email: z
    .string()
    .optional()
    .refine((val) => !val || emailRegex.test(val), { message: 'Enter a valid email' }),
  dob: adultDobSchema,
  gender: z.string().optional(),
  address: z.string().optional(),
  emergencyContactName: z.string().optional(),
  emergencyContactPhone: z.string().optional(),

  licenseNumber: z.string().min(5, 'Driving License Number is required (min 5 chars)'),
  licenseType: z.string().optional(),
  licenseClass: z.string().optional(),
  assetClasses: z.array(z.string()).optional(),
  licenseExpiry: futureExpirySchema,
  drivingExperienceYears: optionalNumber(z.coerce.number().min(0).max(60)),
  preferredShift: z.string().optional(),
  shiftStart: z.string().optional(),
  shiftEnd: z.string().optional(),
  maxDutyHours: optionalNumber(z.coerce.number().min(1).max(24)),

  aadhaarNumber: aadhaarSchema,
  policeVerificationStatus: z.string().optional(),

  branchId: z.string().optional(),
  status: z.string().optional(),
  baseSalary: optionalNumber(z.coerce.number().min(0)),
  hourlyRate: optionalNumber(z.coerce.number().min(0)),
  bankAccountNumber: z.string().optional(),
  ifscCode: ifscSchema,
  notes: z.string().optional(),
});

type DriverFormValues = z.infer<typeof driverSchema>;

interface DriverFormProps {
  initialData?: Driver | null;
  onDone: () => void;
}

export function DriverForm({ initialData, onDone }: DriverFormProps) {
  const toast = useToast();
  const { branches } = useBranchStore();

  // Dynamic Branches from Database
  const dbBranches = branches
    .filter((b) => b.id !== 'all')
    .map((b) => ({
      value: b.id,
      label: `${b.name} (${b.city})`,
    }));

  const defaultBranchId = dbBranches[0]?.value || 'branch_default';

  const [activeTab, setActiveTab] = useState<'personal' | 'license' | 'verification' | 'payroll'>('personal');
  const [createdCredentials, setCreatedCredentials] = useState<{
    username: string;
    temporaryPassword: string;
    phone: string;
    loginUrl: string;
    driverName: string;
  } | null>(null);

  const isEditing = Boolean(initialData && initialData._id);

  // Phase 5 harden: credentials shown once — auto-clear after 60s (copy only, never stored).
  useEffect(() => {
    if (!createdCredentials) return;
    const t = setTimeout(() => setCreatedCredentials(null), 60000);
    return () => clearTimeout(t);
  }, [createdCredentials]);

  const createMutation = useCreateDriver((resData) => {
    if (resData?.credentials) {
      setCreatedCredentials({
        ...resData.credentials,
        driverName: resData.driver?.name || initialValues.name || 'Driver',
      });
    } else {
      onDone();
    }
  });

  const updateMutation = useUpdateDriver(onDone);

  const initialValues: DriverFormValues = {
    name: initialData?.name || '',
    phone: initialData?.phone || '+91 ',
    email: initialData?.email || '',
    dob: initialData?.dob || '',
    gender: initialData?.gender || 'Male',
    address: initialData?.address || '',
    emergencyContactName: initialData?.emergencyContactName || '',
    emergencyContactPhone: initialData?.emergencyContactPhone || '',

    licenseNumber: initialData?.licenseNumber || '',
    licenseType: initialData?.licenseType || 'Commercial LMV',
    licenseClass: (initialData as any)?.licenseClass || '',
    assetClasses: Array.isArray((initialData as any)?.assetClasses) ? (initialData as any).assetClasses : [],
    licenseExpiry: initialData?.licenseExpiry ? new Date(initialData.licenseExpiry).toISOString().split('T')[0] : '',
    drivingExperienceYears: initialData?.drivingExperienceYears || 3,
    preferredShift: initialData?.preferredShift || 'Day Shift',
    shiftStart: (initialData as any)?.shiftStart || '',
    shiftEnd: (initialData as any)?.shiftEnd || '',
    maxDutyHours: (initialData as any)?.maxDutyHours || 10,

    aadhaarNumber: initialData?.aadhaarNumber || '',
    policeVerificationStatus: initialData?.policeVerificationStatus || '',

    branchId: initialData?.branchId || initialData?.branchIds?.[0] || defaultBranchId,
    status: initialData?.status || 'Available',
    baseSalary: initialData?.baseSalary || 22000,
    hourlyRate: initialData?.hourlyRate || 150,
    bankAccountNumber: initialData?.bankAccountNumber || '',
    ifscCode: initialData?.ifscCode || '',
    notes: initialData?.notes || '',
  };

  const {
    register,
    control,
    handleSubmit,
    trigger,
    watch,
    setValue,
    formState: { errors },
  } = useForm<DriverFormValues>({
    resolver: zodResolver(driverSchema),
    defaultValues: initialValues,
  });

  const selectedAssetClasses = watch('assetClasses') ?? [];

  // Calculate error counts per tab
  const personalErrors = ['name', 'phone', 'email', 'dob', 'gender', 'address', 'emergencyContactName', 'emergencyContactPhone'].filter(
    (k) => errors[k as keyof DriverFormValues]
  );
  const licenseErrors = ['licenseNumber', 'licenseType', 'licenseExpiry', 'drivingExperienceYears', 'preferredShift'].filter(
    (k) => errors[k as keyof DriverFormValues]
  );
  const verificationErrors = ['aadhaarNumber', 'policeVerificationStatus'].filter(
    (k) => errors[k as keyof DriverFormValues]
  );
  const payrollErrors = ['branchId', 'status', 'baseSalary', 'hourlyRate', 'bankAccountNumber', 'ifscCode'].filter(
    (k) => errors[k as keyof DriverFormValues]
  );

  const totalErrorCount = Object.keys(errors).length;

  const handleNextStep = async () => {
    if (activeTab === 'personal') {
      const isValid = await trigger(['name', 'phone', 'email', 'dob', 'gender', 'address', 'emergencyContactName', 'emergencyContactPhone']);
      if (isValid) {
        setActiveTab('license');
      } else {
        toast('⚠️ Please fill out all required personal details (Full Name & Phone) before proceeding.', 'danger');
      }
    } else if (activeTab === 'license') {
      const isValid = await trigger(['licenseNumber', 'licenseType', 'licenseExpiry', 'drivingExperienceYears', 'preferredShift']);
      if (isValid) {
        setActiveTab('verification');
      } else {
        toast('⚠️ Please enter a valid Driving License number before proceeding.', 'danger');
      }
    } else if (activeTab === 'verification') {
      const isValid = await trigger(['aadhaarNumber', 'policeVerificationStatus']);
      if (isValid) {
        setActiveTab('payroll');
      } else {
        toast('⚠️ Please fix any government verification field errors before proceeding.', 'danger');
      }
    }
  };

  const handlePrevStep = () => {
    if (activeTab === 'payroll') setActiveTab('verification');
    else if (activeTab === 'verification') setActiveTab('license');
    else if (activeTab === 'license') setActiveTab('personal');
  };

  const onInvalid = () => {
    if (personalErrors.length > 0) {
      setActiveTab('personal');
      toast(`⚠️ Validation Error: Fix ${personalErrors.length} required field(s) in Tab 1 (Personal & Contact)`, 'danger');
    } else if (licenseErrors.length > 0) {
      setActiveTab('license');
      toast(`⚠️ Validation Error: Fix ${licenseErrors.length} required field(s) in Tab 2 (License & Experience)`, 'danger');
    } else if (verificationErrors.length > 0) {
      setActiveTab('verification');
      toast(`⚠️ Validation Error: Fix ${verificationErrors.length} required field(s) in Tab 3 (Govt Verification)`, 'danger');
    } else if (payrollErrors.length > 0) {
      setActiveTab('payroll');
      toast(`⚠️ Validation Error: Fix ${payrollErrors.length} required field(s) in Tab 4 (Hub & Payroll)`, 'danger');
    }
  };

  const onSubmit = (values: DriverFormValues) => {
    const optionalText = (value?: string) => {
      const trimmed = value?.trim();
      return trimmed ? trimmed : undefined;
    };
    const payload = {
      ...values,
      email: optionalText(values.email),
      dob: optionalText(values.dob),
      address: optionalText(values.address),
      emergencyContactName: optionalText(values.emergencyContactName),
      emergencyContactPhone: optionalText(values.emergencyContactPhone),
      licenseType: optionalText(values.licenseType),
      licenseClass: optionalText(values.licenseClass),
      licenseExpiry: values.licenseExpiry || undefined,
      preferredShift: optionalText(values.preferredShift),
      shiftStart: optionalText(values.shiftStart),
      shiftEnd: optionalText(values.shiftEnd),
      aadhaarNumber: optionalText(values.aadhaarNumber),
      policeVerificationStatus: optionalText(values.policeVerificationStatus),
      bankAccountNumber: optionalText(values.bankAccountNumber),
      ifscCode: optionalText(values.ifscCode)?.toUpperCase(),
      notes: optionalText(values.notes),
      branchIds: values.branchId ? [values.branchId] : [],
    };

    if (isEditing && initialData) {
      updateMutation.mutate({ id: initialData._id, input: payload });
    } else {
      createMutation.mutate(payload);
    }
  };

  const isPending = createMutation.isPending || updateMutation.isPending;

  return (
    <div className="space-y-5 text-xs font-sans">
      {/* Validation Error Banner if present */}
      {totalErrorCount > 0 && (
        <div className="bg-rose-50 border border-rose-300 p-3.5 rounded-xl text-rose-900 flex items-center justify-between text-xs font-bold animate-in fade-in">
          <div className="flex items-center gap-2">
            <span className="text-base">⚠️</span>
            <div>
              <p>Form Validation Failed ({totalErrorCount} error{totalErrorCount > 1 ? 's' : ''})</p>
              <p className="text-[11px] font-normal text-rose-800">
                {personalErrors.length > 0 && '• Fix errors in Tab 1 (Personal) '}
                {licenseErrors.length > 0 && '• Fix errors in Tab 2 (License) '}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onInvalid}
            className="px-3 py-1 bg-rose-700 hover:bg-rose-800 text-white font-bold rounded-lg text-xs"
          >
            Jump to Error →
          </button>
        </div>
      )}

      <form onSubmit={handleSubmit(onSubmit, onInvalid)} className="space-y-5" noValidate>
        {/* Navigation Tabs */}
        <div className="flex border-b border-slate-200 gap-1.5 font-semibold text-slate-600 overflow-x-auto pb-1">
          <button
            type="button"
            onClick={() => setActiveTab('personal')}
            className={`px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 ${
              activeTab === 'personal' ? 'bg-slate-900 text-white font-black shadow-xs' : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            <span>👤</span> 1. Personal & Contact
            {personalErrors.length > 0 && (
              <span className="px-1.5 py-0.5 bg-rose-500 text-white text-[9px] font-black rounded-full">
                {personalErrors.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('license')}
            className={`px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 ${
              activeTab === 'license' ? 'bg-slate-900 text-white font-black shadow-xs' : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            <span>🚗</span> 2. License & Experience
            {licenseErrors.length > 0 && (
              <span className="px-1.5 py-0.5 bg-rose-500 text-white text-[9px] font-black rounded-full">
                {licenseErrors.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('verification')}
            className={`px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 ${
              activeTab === 'verification' ? 'bg-slate-900 text-white font-black shadow-xs' : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            <span>🪪</span> 3. Govt Verification
            {verificationErrors.length > 0 && (
              <span className="px-1.5 py-0.5 bg-rose-500 text-white text-[9px] font-black rounded-full">
                {verificationErrors.length}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('payroll')}
            className={`px-3.5 py-2 rounded-xl transition flex items-center gap-1.5 ${
              activeTab === 'payroll' ? 'bg-slate-900 text-white font-black shadow-xs' : 'hover:bg-slate-100 text-slate-700'
            }`}
          >
            <span>💼</span> 4. Hub & Payroll
            {payrollErrors.length > 0 && (
              <span className="px-1.5 py-0.5 bg-rose-500 text-white text-[9px] font-black rounded-full">
                {payrollErrors.length}
              </span>
            )}
          </button>
        </div>

        {/* TAB 1: PERSONAL & CONTACT DETAILS */}
        {activeTab === 'personal' && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dr-name" className="field-label font-bold text-slate-800">Full Name *</label>
                <Input id="dr-name" placeholder="e.g. Rajesh Kumar" error={errors.name?.message} {...register('name')} />
              </div>
              <div>
                <label htmlFor="dr-phone" className="field-label font-bold text-slate-800">Phone (+91) *</label>
                <Controller
                  name="phone"
                  control={control}
                  render={({ field }) => (
                    <PhoneInput id="dr-phone" value={field.value} onChange={field.onChange} error={errors.phone?.message} />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-email" className="field-label font-semibold text-slate-700">Email Address</label>
                <Input id="dr-email" type="email" placeholder="rajesh.driver@company.com" error={errors.email?.message} {...register('email')} />
              </div>
              <div>
                <label htmlFor="dr-dob" className="field-label font-semibold text-slate-700">Date of Birth</label>
                <Controller
                  name="dob"
                  control={control}
                  render={({ field }) => (
                    <DatePicker id="dr-dob" value={field.value ?? ''} onChange={field.onChange} />
                  )}
                />
                {errors.dob?.message && <p className="mt-1 text-xs text-rose-600">{errors.dob.message}</p>}
              </div>
              <div>
                <label htmlFor="dr-gender" className="field-label font-semibold text-slate-700">Gender</label>
                <Controller
                  name="gender"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-gender"
                      value={field.value ?? 'Male'}
                      onChange={field.onChange}
                      options={[
                        { value: 'Male', label: 'Male' },
                        { value: 'Female', label: 'Female' },
                        { value: 'Other', label: 'Other' },
                      ]}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-emerg-name" className="field-label font-semibold text-slate-700">Emergency Contact Person</label>
                <Input id="dr-emerg-name" placeholder="Spouse / Parent Name" {...register('emergencyContactName')} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="dr-emerg-phone" className="field-label font-semibold text-slate-700">Emergency Contact Mobile</label>
                <Input id="dr-emerg-phone" placeholder="+91 98765 43210" {...register('emergencyContactPhone')} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="dr-address" className="field-label font-semibold text-slate-700">Full Residential Address</label>
                <Input id="dr-address" placeholder="Flat No., Street, Jubilee Hills, Hyderabad - 500033" {...register('address')} />
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: LICENSE & DRIVING EXPERIENCE */}
        {activeTab === 'license' && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dr-lic-no" className="field-label font-bold text-slate-800">Driving License Number (DL) *</label>
                <Input id="dr-lic-no" placeholder="TS-09-2022-008921" error={errors.licenseNumber?.message} {...register('licenseNumber')} />
              </div>
              <div>
                <label htmlFor="dr-lic-type" className="field-label font-semibold text-slate-700">License Category</label>
                <Controller
                  name="licenseType"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-lic-type"
                      value={field.value ?? 'Commercial LMV'}
                      onChange={field.onChange}
                      options={[
                        { value: 'Commercial LMV', label: 'Commercial LMV Badge' },
                        { value: 'Private LMV', label: 'Private LMV' },
                        { value: 'Heavy Transport', label: 'Heavy Goods / Transport (HTV)' },
                        { value: 'Executive Chauffeur', label: 'Executive Chauffeur Specialist' },
                      ]}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-lic-exp" className="field-label font-semibold text-slate-700">License Expiry Date</label>
                <Controller
                  name="licenseExpiry"
                  control={control}
                  render={({ field }) => (
                    <DatePicker id="dr-lic-exp" value={field.value ?? ''} onChange={field.onChange} />
                  )}
                />
                {errors.licenseExpiry?.message && <p className="mt-1 text-xs text-rose-600">{errors.licenseExpiry.message}</p>}
              </div>
              <div>
                <label htmlFor="dr-exp-yrs" className="field-label font-semibold text-slate-700">Driving Experience (Years)</label>
                <Input id="dr-exp-yrs" type="number" min={0} placeholder="5" {...register('drivingExperienceYears')} />
              </div>
              <div className="sm:col-span-2">
                <label className="field-label font-semibold text-slate-700">Qualified asset classes</label>
                <div className="flex flex-wrap gap-2">
                  {[
                    ['car', 'Car'],
                    ['bike', 'Bike'],
                    ['threeWheeler', '3W'],
                    ['tempo', 'Tempo'],
                    ['bus', 'Bus'],
                    ['truck', 'Truck'],
                    ['trailer', 'Trailer'],
                    ['jcb', 'JCB'],
                    ['crane', 'Crane'],
                    ['equipment', 'Equipment'],
                  ].map(([value, label]) => {
                    const checked = selectedAssetClasses.includes(value);
                    return (
                      <button
                        key={value}
                        type="button"
                        onClick={() =>
                          setValue(
                            'assetClasses',
                            checked
                              ? selectedAssetClasses.filter((c) => c !== value)
                              : [...selectedAssetClasses, value],
                            { shouldDirty: true },
                          )
                        }
                        className={`rounded-full border px-3 py-1.5 text-xs font-bold transition ${
                          checked
                            ? 'border-teal-600 bg-teal-50 text-teal-800'
                            : 'border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
                <p className="mt-1 text-[11px] text-slate-400">
                  Empty means legacy car-only. Bus/truck/JCB/crane dispatch requires the matching class.
                </p>
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="dr-shift" className="field-label font-semibold text-slate-700">Preferred Duty Shift</label>
                <Controller
                  name="preferredShift"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-shift"
                      value={field.value ?? 'Day Shift'}
                      onChange={field.onChange}
                      options={[
                        { value: 'Day Shift', label: 'Day Shift (6:00 AM - 4:00 PM)' },
                        { value: 'Night Shift', label: 'Night Shift (4:00 PM - 2:00 AM)' },
                        { value: 'Flexible 24x7', label: 'Flexible 24x7 On-Call' },
                        { value: 'Outstation Highway', label: 'Outstation Highway Travel Specialist' },
                      ]}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-shift-start" className="field-label font-semibold text-slate-700">Duty start (optional)</label>
                <Input id="dr-shift-start" type="time" {...register('shiftStart')} />
              </div>
              <div>
                <label htmlFor="dr-shift-end" className="field-label font-semibold text-slate-700">Duty end (optional)</label>
                <Input id="dr-shift-end" type="time" {...register('shiftEnd')} />
              </div>
              <div>
                <label htmlFor="dr-max-duty" className="field-label font-semibold text-slate-700">Max continuous duty (hours)</label>
                <Input id="dr-max-duty" type="number" min={1} max={24} {...register('maxDutyHours')} />
              </div>
              <p className="sm:col-span-2 text-[11px] text-slate-400">
                Set duty hours to block dispatch outside the shift. The fatigue limit blocks trip start after this many continuous hours. Leave shift blank for 24x7 availability.
              </p>
            </div>
          </div>
        )}

        {/* TAB 3: GOVERNMENT VERIFICATION */}
        {activeTab === 'verification' && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label htmlFor="dr-aadhaar" className="field-label font-semibold text-slate-700">Aadhaar Card Number</label>
                <Input id="dr-aadhaar" placeholder="XXXX-XXXX-8921" error={errors.aadhaarNumber?.message} {...register('aadhaarNumber')} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="dr-police-status" className="field-label font-semibold text-slate-700">Police Verification Status</label>
                <Controller
                  name="policeVerificationStatus"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-police-status"
                      value={field.value ?? ''}
                      onChange={field.onChange}
                      placeholder="Not checked yet"
                      options={[
                        { value: 'Cleared ✓', label: 'Cleared — police verification done' },
                        { value: 'Pending Verification', label: 'Verification in progress' },
                        { value: 'Rejected', label: 'Rejected or flagged' },
                      ]}
                    />
                  )}
                />
              </div>
            </div>
          </div>
        )}

        {/* TAB 4: HUB & PAYROLL */}
        {activeTab === 'payroll' && (
          <div className="space-y-4 animate-in fade-in">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label htmlFor="dr-branch" className="field-label font-bold text-slate-800">
                  Assigned Branch / Hub (Database Synced) *
                </label>
                <Controller
                  name="branchId"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-branch"
                      value={field.value || defaultBranchId}
                      onChange={field.onChange}
                      options={
                        dbBranches.length > 0
                          ? dbBranches
                          : [
                              { value: 'branch-hyd', label: 'Hyderabad Hitec City Hub' },
                              { value: 'branch-blr', label: 'Bengaluru Airport Hub' },
                            ]
                      }
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-status-sel" className="field-label font-semibold text-slate-700">Driver Availability Status</label>
                <Controller
                  name="status"
                  control={control}
                  render={({ field }) => (
                    <Select
                      id="dr-status-sel"
                      value={field.value ?? 'Available'}
                      onChange={field.onChange}
                      options={[
                        { value: 'Available', label: 'Available (Ready for Duty)' },
                        { value: 'On Duty', label: 'On Duty (Assigned to Trip)' },
                        { value: 'Off Duty', label: 'Off Duty' },
                        { value: 'On Leave', label: 'On Leave' },
                        { value: 'Inactive', label: 'Inactive / Suspended' },
                      ]}
                    />
                  )}
                />
              </div>
              <div>
                <label htmlFor="dr-salary" className="field-label font-semibold text-slate-700">Base Monthly Salary (₹)</label>
                <Input id="dr-salary" type="number" min={0} placeholder="22000" {...register('baseSalary')} />
              </div>
              <div>
                <label htmlFor="dr-hourly" className="field-label font-semibold text-slate-700">Overtime / Hourly Rate (₹/hr)</label>
                <Input id="dr-hourly" type="number" min={0} placeholder="150" {...register('hourlyRate')} />
              </div>
              <div>
                <label htmlFor="dr-bank" className="field-label font-semibold text-slate-700">Bank Account Number</label>
                <Input id="dr-bank" placeholder="990812345678" {...register('bankAccountNumber')} />
              </div>
              <div>
                <label htmlFor="dr-ifsc" className="field-label font-semibold text-slate-700">Bank IFSC Code</label>
                <Input id="dr-ifsc" placeholder="HDFC0000123" error={errors.ifscCode?.message} {...register('ifscCode')} />
              </div>
              <div className="sm:col-span-2">
                <label htmlFor="dr-notes" className="field-label font-semibold text-slate-700">Internal Admin Notes & Special Skills</label>
                <Input id="dr-notes" placeholder="Fluent in English, Hindi & Telugu. Certified for VIP Fleet." {...register('notes')} />
              </div>
            </div>
          </div>
        )}

        {/* Action Footer */}
        <div className="flex flex-wrap justify-between items-center pt-4 border-t border-slate-200 gap-2">
          <div className="flex items-center gap-2">
            {activeTab !== 'personal' && (
              <Button type="button" variant="secondary" onClick={handlePrevStep} className="text-xs font-bold">
                ← Previous Step
              </Button>
            )}
            <Button type="button" variant="secondary" onClick={onDone} className="text-xs">
              Cancel
            </Button>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-[11px] text-slate-500 font-mono hidden sm:inline mr-1">
              Step {activeTab === 'personal' ? '1' : activeTab === 'license' ? '2' : activeTab === 'verification' ? '3' : '4'} of 4
            </span>

            {activeTab !== 'payroll' ? (
              <Button
                key="driver-wizard-next"
                type="button"
                onClick={handleNextStep}
                className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-xs"
              >
                {activeTab === 'personal' && 'Next: License & Experience →'}
                {activeTab === 'license' && 'Next: Govt Verification →'}
                {activeTab === 'verification' && 'Next: Hub & Payroll →'}
              </Button>
            ) : (
              <Button
                key="driver-wizard-save"
                type="submit"
                loading={isPending}
                className="bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-xs shadow-xs"
              >
                {isEditing ? 'Update Driver Profile ✓' : 'Save New Driver →'}
              </Button>
            )}
          </div>
        </div>
      </form>

      {/* Modal: Driver Login Credentials Modal (Shown after successful driver creation) */}
      {createdCredentials && (
        <div className="fixed inset-0 bg-slate-900/80 backdrop-blur-xs flex items-center justify-center p-4 z-50">
          <div className="bg-white border border-slate-200 p-6 rounded-3xl w-full max-w-md space-y-4 shadow-2xl animate-in fade-in font-sans">
            <div className="text-center space-y-1">
              <div className="w-12 h-12 bg-emerald-100 text-emerald-800 rounded-full flex items-center justify-center text-2xl mx-auto font-black">
                🎉
              </div>
              <h3 className="text-xl font-black text-slate-900">Driver Created Successfully!</h3>
              <p className="text-xs text-slate-500">
                Default App login credentials generated for <strong>{createdCredentials.driverName}</strong>.
                Copy them now — this panel auto-clears in 60 seconds and credentials are never stored.
              </p>
            </div>

            <div className="bg-slate-900 text-white p-4 rounded-2xl space-y-3 font-mono text-xs border border-slate-800">
              <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                <span className="text-slate-400">Driver Username / ID:</span>
                <strong className="text-emerald-400 font-bold">{createdCredentials.username}</strong>
              </div>
              <div className="flex justify-between items-center border-b border-slate-800 pb-2">
                <span className="text-slate-400">Default Password:</span>
                <span className="px-2.5 py-1 bg-amber-400/20 text-amber-300 border border-amber-400/40 rounded font-black text-sm">
                  {createdCredentials.temporaryPassword}
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="text-slate-400">Driver App Login URL:</span>
                <span className="text-sky-300 text-[10px]">/auth/login</span>
              </div>
            </div>

            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  const textToCopy = `Driver Login Credentials:\nUsername: ${createdCredentials.username}\nPassword: ${createdCredentials.temporaryPassword}\nLogin URL: ${createdCredentials.loginUrl}`;
                  navigator.clipboard.writeText(textToCopy);
                  toast('Credentials copied to clipboard!', 'ok');
                }}
                className="w-full py-2.5 bg-emerald-700 hover:bg-emerald-800 text-white font-extrabold rounded-xl text-xs shadow-xs"
              >
                📋 Copy Login Credentials
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatedCredentials(null);
                  onDone();
                }}
                className="w-full py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-800 font-bold rounded-xl text-xs"
              >
                Close & Finish
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
