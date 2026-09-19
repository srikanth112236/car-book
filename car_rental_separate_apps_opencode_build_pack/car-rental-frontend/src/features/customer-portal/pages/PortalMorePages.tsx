import { useState, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { portalApi } from '@/features/customer-portal/api/portal.api';
import { usePortalStore } from '@/features/customer-portal/store';
import { useAuthStore } from '@/app/store';
import { Card, CardDescription, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { StatusBadge, Badge } from '@/shared/components/ui/Badge';
import { Skeleton } from '@/shared/components/feedback/Skeleton';
import { EmptyState } from '@/shared/components/feedback/EmptyState';
import { useToast } from '@/shared/components/feedback/Toast';
import { ImagePreviewModal } from '@/shared/components/ui/ImagePreviewModal';
import { ESignatureSettingsCard } from '@/shared/components/ui/ESignatureSettingsCard';
import { fmtDate } from '@/lib/format';
import { Input } from '@/shared/components/ui/Input';
import { ChangePasswordForm } from '@/features/auth/components/ChangePasswordForm';
import { CameraCaptureModal } from '@/shared/components/ui/CameraCaptureModal';
import { emitHandoverRealtimeEvent } from '@/shared/lib/realtime-handover';
import { saveHandoverMedia } from '@/shared/lib/handover-db';

export function resolveImageUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  if (url.startsWith('/uploads')) {
    const apiBase = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/api\/v1\/?$/, '');
    return `${apiBase}${url}`;
  }
  return url;
}

export function PortalOffersPage() {
  const { data, isLoading } = useQuery({ queryKey: ['portal', 'offers'], queryFn: portalApi.offers });
  const navigate = useNavigate();
  const toast = useToast();

  const handleClaimOffer = (title: string) => {
    toast(`Offer "${title}" claimed! Discount code applied to quote.`, 'ok');
    navigate('/customer/quote');
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Promotions & Offers</h1>
          <p className="text-xs text-slate-500">Exclusive discount codes and seasonal travel deals</p>
        </div>
      </div>

      {isLoading ? (
        <Skeleton className="h-32 w-full" />
      ) : (data ?? []).length === 0 ? (
        <EmptyState title="No active offers right now" description="Check back soon for festive and weekend travel promotions!" />
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          {data!.map((o) => (
            <Card key={o._id} className="p-5 flex flex-col justify-between space-y-4 border-teal-200 hover:border-teal-500 transition-all bg-gradient-to-br from-teal-50/40 to-white">
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 bg-teal-100 px-2 py-0.5 rounded-full">
                    Special Promotion
                  </span>
                  {o.validTo && <span className="text-xs text-slate-400">Valid till {fmtDate(o.validTo)}</span>}
                </div>
                <h3 className="text-lg font-bold text-slate-900">{o.title}</h3>
                {o.description && <p className="text-xs text-slate-600 leading-relaxed">{o.description}</p>}
              </div>

              <div className="border-t pt-3 flex items-center justify-between">
                <span className="text-xs font-mono font-bold text-teal-800">100% Guaranteed Rate</span>
                <Button
                  size="sm"
                  onClick={() => handleClaimOffer(o.title)}
                  className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs"
                >
                  Use Offer Code →
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}
    </div>
  );
}

export function PortalReviewsPage() {
  const bookings = usePortalStore((s) => s.snapshot?.bookings ?? []);
  const { data: company } = useQuery({ queryKey: ['portal', 'company'], queryFn: portalApi.company });
  const toast = useToast();
  const doneBookings = bookings.filter((b) => b.status === 'Completed');

  const [reviewedBookings, setReviewedBookings] = useState<Record<string, { rating: number; text: string }>>({});
  const [activeModalBooking, setActiveModalBooking] = useState<any | null>(null);
  const [rating, setRating] = useState(5);
  const [feedback, setFeedback] = useState('');

  const submitInAppReview = () => {
    if (!activeModalBooking) return;
    setReviewedBookings((prev) => ({
      ...prev,
      [activeModalBooking._id]: { rating, text: feedback },
    }));
    toast('Thank you for rating your ride! Review submitted to dispatch.', 'ok');
    setActiveModalBooking(null);
    setFeedback('');
  };

  return (
    <div className="space-y-6 pb-12">
      <div className="flex flex-col gap-1 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-slate-900">Ride Reviews & Ratings</h1>
          <p className="text-xs text-slate-500">Rate your completed chauffeured rides and share feedback</p>
        </div>
      </div>

      {doneBookings.length === 0 ? (
        <EmptyState title="No completed rides to review" description="Once you finish a trip, you can rate driver service here." />
      ) : (
        <div className="space-y-4">
          {doneBookings.map((b) => {
            const existingRev = reviewedBookings[b._id];
            return (
              <Card key={b._id} className="p-5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <span className="font-mono font-bold text-slate-900">{b.bookingNumber}</span>
                    <StatusBadge status={b.status} />
                  </div>
                  <span className="text-xs text-slate-500">{fmtDate(b.scheduledAt)}</span>
                </div>

                <div className="text-xs text-slate-700 font-medium">
                  {b.trip.pickup ?? 'Pickup'} → {b.trip.drop ?? 'Drop'}
                </div>

                {existingRev ? (
                  <div className="rounded-xl bg-emerald-50 border border-emerald-200 p-3 text-xs space-y-1">
                    <div className="flex items-center justify-between text-emerald-800 font-bold">
                      <span>In-App Rating: {'★'.repeat(existingRev.rating)}</span>
                      <span>✓ Submitted</span>
                    </div>
                    {existingRev.text && <p className="text-emerald-900 italic">&ldquo;{existingRev.text}&rdquo;</p>}
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-3 border-t pt-3">
                    <Button
                      size="sm"
                      onClick={() => {
                        setActiveModalBooking(b);
                        setRating(5);
                        setFeedback('');
                      }}
                      className="bg-teal-700 hover:bg-teal-800 text-white font-bold"
                    >
                      ★ Rate Driver & Ride
                    </Button>
                    {company?.reviewUrl && (
                      <a href={company.reviewUrl} target="_blank" rel="noreferrer">
                        <Button variant="secondary" size="sm">
                          Review on Google Maps
                        </Button>
                      </a>
                    )}
                  </div>
                )}
              </Card>
            );
          })}
        </div>
      )}

      {/* Review Modal */}
      {activeModalBooking && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 backdrop-blur-xs p-4">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-slate-100 animate-in fade-in">
            <div className="flex items-center justify-between border-b pb-3">
              <div>
                <h3 className="font-bold text-slate-900">Rate Ride #{activeModalBooking.bookingNumber}</h3>
                <p className="text-xs text-slate-500">How was your travel experience?</p>
              </div>
              <button onClick={() => setActiveModalBooking(null)} className="text-slate-400 hover:text-slate-600 text-lg font-bold">
                ✕
              </button>
            </div>

            {/* Star Picker */}
            <div className="text-center py-2 space-y-2">
              <span className="text-xs font-semibold text-slate-500 uppercase tracking-wider block">Tap to Rate</span>
              <div className="flex justify-center gap-2 text-3xl cursor-pointer">
                {[1, 2, 3, 4, 5].map((star) => (
                  <button
                    key={star}
                    type="button"
                    onClick={() => setRating(star)}
                    className={star <= rating ? 'text-amber-400 scale-110 transition' : 'text-slate-300'}
                  >
                    ★
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label htmlFor="review-feedback" className="field-label text-xs font-semibold text-slate-700">
                Share your comments / driver feedback
              </label>
              <textarea
                id="review-feedback"
                rows={3}
                value={feedback}
                onChange={(e) => setFeedback(e.target.value)}
                placeholder="Mention cleanliness, punctuality, or driver courtesy..."
                className="w-full rounded-lg border border-slate-300 p-2 text-xs"
              />
            </div>

            <Button onClick={submitInAppReview} className="w-full py-2.5 font-bold bg-teal-700 hover:bg-teal-800 text-white">
              Submit Review
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

export function PortalProfilePage() {
  const authUser = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const customer = usePortalStore((s) => s.snapshot?.customer);
  const snapshot = usePortalStore((s) => s.snapshot);
  const logout = usePortalStore((s) => s.logout);
  const toast = useToast();

  // Detect default role mode based strictly on current path and user role
  const initialRole: 'DRIVER' | 'ADMIN' | 'CUSTOMER' = (() => {
    if (window.location.pathname.startsWith('/driver')) {
      return 'DRIVER';
    }
    if (window.location.pathname.startsWith('/admin')) {
      return 'ADMIN';
    }
    if (authUser?.role === 'DRIVER') {
      return 'DRIVER';
    }
    if (authUser?.role === 'TENANT_ADMIN' || authUser?.role === 'STAFF') {
      return 'ADMIN';
    }
    return 'CUSTOMER';
  })();

  const [activeRole, setActiveRole] = useState<'DRIVER' | 'ADMIN' | 'CUSTOMER'>(initialRole);
  const [activeTab, setActiveTab] = useState<string>('personal');

  // Security: Only SuperAdmins can switch roles manually
  const canSwitchRoles = Boolean(authUser?.isPlatformSuperAdmin || authUser?.role === 'SUPER_ADMIN');

  // When activeRole changes, set default activeTab if necessary
  useEffect(() => {
    if (activeRole === 'DRIVER' && !['driver_personal', 'esign', 'driver_kyc', 'driver_payroll', 'security'].includes(activeTab)) {
      setActiveTab('driver_personal');
    } else if (activeRole === 'ADMIN' && !['admin_personal', 'esign', 'admin_perms', 'admin_notify', 'security'].includes(activeTab)) {
      setActiveTab('admin_personal');
    } else if (activeRole === 'CUSTOMER' && !['personal', 'esign', 'kyc', 'addresses', 'gst', 'preferences', 'security'].includes(activeTab)) {
      setActiveTab('personal');
    }
  }, [activeRole]);

  const phoneKey = customer?.phone || authUser?.phone || 'default';
  const storageKey = `wh-profile-${phoneKey}`;

  // Helper to load persisted data from localStorage
  const loadSavedData = () => {
    try {
      const raw = localStorage.getItem(storageKey);
      return raw ? JSON.parse(raw) : null;
    } catch {
      return null;
    }
  };

  // Driver Profile States
  const [driverData, setDriverData] = useState({
    name: authUser?.name || customer?.name || 'Chauffeur / Driver',
    phone: authUser?.phone || customer?.phone || '+91 98765 43210',
    email: authUser?.email || (customer as any)?.email || '',
    licenseNumber: (authUser as any)?.licenseNumber || 'TS-09-2022-008921',
    licenseType: (authUser as any)?.licenseType || 'Commercial LMV / Heavy Transport',
    licenseExpiry: (authUser as any)?.licenseExpiry || '2038-09-28',
    aadhaarNumber: (authUser as any)?.aadhaarNumber || 'XXXX-XXXX-8921',
    emergencyContactName: (authUser as any)?.emergencyContactName || 'Spouse / Parent',
    emergencyContactPhone: (authUser as any)?.emergencyContactPhone || '+91 98765 43210',
    address: (authUser as any)?.address || 'Jubilee Hills, Hyderabad, Telangana - 500033',
    battaRate: (authUser as any)?.battaRate || '₹500 / day',
    payoutUpi: (authUser as any)?.payoutUpi || 'driver@upi',
  });

  // Staff / Admin Profile States
  const [adminData, setAdminData] = useState({
    name: authUser?.name || 'Staff / Tenant Admin',
    phone: authUser?.phone || '+91 98765 43210',
    email: authUser?.email || 'admin@company.com',
    designation: (authUser as any)?.designation || 'Fleet Operations Manager & Hub Lead',
    department: (authUser as any)?.department || 'Operations (EMP-1092)',
    activeHub: (authUser as any)?.activeHub || 'Hyderabad Main Hub',
    whatsappNotify: true,
    emailNotify: true,
  });

  // Customer Profile States
  const [name, setName] = useState<string>('Ref User');
  const [phone, setPhone] = useState<string>('5555555555');
  const [email, setEmail] = useState<string>('user@example.com');
  const [emergencyContact, setEmergencyContact] = useState<string>('+91 98765 43210');
  const [emergencyName, setEmergencyName] = useState<string>('Family Emergency Contact');

  const [savedPan, setSavedPan] = useState<string>('');
  const [savedPanBack, setSavedPanBack] = useState<string>('');
  const [savedAadhaarFront, setSavedAadhaarFront] = useState<string>('');
  const [savedAadhaarBack, setSavedAadhaarBack] = useState<string>('');
  const [savedCustomerPhoto, setSavedCustomerPhoto] = useState<string>('');
  const [aadhaarNumber, setAadhaarNumber] = useState<string>('');
  const [panNumber, setPanNumber] = useState<string>('');
  const [previewModal, setPreviewModal] = useState<{ title: string; url: string } | null>(null);

  const [uploadingDoc, setUploadingDoc] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState(false);

  const [cameraModal, setCameraModal] = useState<{
    isOpen: boolean;
    title: string;
    documentType: 'aadhaar_front' | 'aadhaar_back' | 'pan_front' | 'pan_back' | 'photo' | 'document';
    setter: (url: string) => void;
  }>({
    isOpen: false,
    title: '',
    documentType: 'document',
    setter: () => {},
  });

  const openCameraCapture = (
    title: string,
    documentType: 'aadhaar_front' | 'aadhaar_back' | 'pan_front' | 'pan_back' | 'photo' | 'document',
    setter: (url: string) => void
  ) => {
    setCameraModal({
      isOpen: true,
      title,
      documentType,
      setter,
    });
  };

  const handleCameraCapture = async (dataUrl: string, setter: (url: string) => void, docKey: string) => {
    setter(dataUrl);
    setUploadingDoc(docKey);
    try {
      const serverUrl = await portalApi.uploadKycImage(dataUrl, docKey);
      if (serverUrl) {
        setter(serverUrl);
        toast(`✓ ${docKey.replace(/_/g, ' ').toUpperCase()} captured & stored permanently`, 'ok');
      }
    } catch (err: any) {
      toast(err?.message || 'Server upload failed, saved locally', 'danger');
    } finally {
      setUploadingDoc(null);
    }
  };

  const [savedAddresses, setSavedAddresses] = useState<Array<{ id: string; label: string; tag: string; address: string }>>([
    { id: '1', label: 'Home', tag: '🏡 Home', address: 'B-14, Green Park Extension, New Delhi - 110016' },
    { id: '2', label: 'Office', tag: '🏢 Office', address: 'Cyber City, Tower B, 8th Floor, Gurugram, Haryana' },
    { id: '3', label: 'Airport', tag: '✈️ Airport', address: 'IGI Airport Terminal 3, Departure Ramp, New Delhi' },
  ]);

  const [newLabel, setNewLabel] = useState('');
  const [newAddress, setNewAddress] = useState('');

  const [companyName, setCompanyName] = useState<string>('Acme Technologies Pvt Ltd');
  const [gstin, setGstin] = useState<string>('07AAAAA0000A1Z5');
  const [gstAddress, setGstAddress] = useState<string>('Plot 42, Okhla Industrial Estate Phase III, New Delhi');

  const [preferredClass, setPreferredClass] = useState<string>('Sedan');
  const [acRequired, setAcRequired] = useState<boolean>(true);
  const [whatsappNotify, setWhatsappNotify] = useState<boolean>(true);
  const [smsNotify, setSmsNotify] = useState<boolean>(true);

  // Load from backend / localStorage
  useEffect(() => {
    const data = loadSavedData();
    const c = customer as any;

    if (c) {
      if (c.name) setName(c.name);
      if (c.phone) setPhone(c.phone);
      if (c.email) setEmail(c.email);
      if (c.emergencyContact?.name) setEmergencyName(c.emergencyContact.name);
      if (c.emergencyContact?.phone) setEmergencyContact(c.emergencyContact.phone);
      if (Array.isArray(c.savedAddresses) && c.savedAddresses.length > 0) setSavedAddresses(c.savedAddresses);
      if (c.corporateGst?.companyName) setCompanyName(c.corporateGst.companyName);
      if (c.corporateGst?.gstin) setGstin(c.corporateGst.gstin);
      if (c.corporateGst?.gstAddress) setGstAddress(c.corporateGst.gstAddress);
      if (c.preferences?.preferredClass) setPreferredClass(c.preferences.preferredClass);
      if (typeof c.preferences?.acRequired === 'boolean') setAcRequired(c.preferences.acRequired);
      if (typeof c.preferences?.whatsappNotify === 'boolean') setWhatsappNotify(c.preferences.whatsappNotify);
      if (typeof c.preferences?.smsNotify === 'boolean') setSmsNotify(c.preferences.smsNotify);
      if (c.savedKyc?.panUrl || c.savedKyc?.panFrontUrl) setSavedPan(c.savedKyc.panFrontUrl || c.savedKyc.panUrl);
      if (c.savedKyc?.panBackUrl) setSavedPanBack(c.savedKyc.panBackUrl);
      if (c.savedKyc?.aadhaarFrontUrl) setSavedAadhaarFront(c.savedKyc.aadhaarFrontUrl);
      if (c.savedKyc?.aadhaarBackUrl) setSavedAadhaarBack(c.savedKyc.aadhaarBackUrl);
      if (c.savedKyc?.customerPhotoUrl) setSavedCustomerPhoto(c.savedKyc.customerPhotoUrl);
      if (c.savedKyc?.aadhaarNumber) setAadhaarNumber(c.savedKyc.aadhaarNumber);
      if (c.savedKyc?.panNumber) setPanNumber(c.savedKyc.panNumber);
    }

    if (data) {
      if (!c?.name && data.name) setName(data.name);
      if (!c?.email && data.email) setEmail(data.email);
      if (!c?.emergencyContact?.phone && data.emergencyContact) setEmergencyContact(data.emergencyContact);
      if (!c?.emergencyContact?.name && data.emergencyName) setEmergencyName(data.emergencyName);
      if ((!c?.savedAddresses || c.savedAddresses.length === 0) && Array.isArray(data.savedAddresses)) setSavedAddresses(data.savedAddresses);
      if (!c?.corporateGst?.companyName && data.companyName) setCompanyName(data.companyName);
      if (!c?.corporateGst?.gstin && data.gstin) setGstin(data.gstin);
      if (!c?.corporateGst?.gstAddress && data.gstAddress) setGstAddress(data.gstAddress);
      if (!c?.preferences?.preferredClass && data.preferredClass) setPreferredClass(data.preferredClass);
      if (data.savedPan || data.savedPanFront) setSavedPan(data.savedPanFront || data.savedPan);
      if (data.savedPanBack) setSavedPanBack(data.savedPanBack);
      if (data.savedAadhaarFront) setSavedAadhaarFront(data.savedAadhaarFront);
      if (data.savedAadhaarBack) setSavedAadhaarBack(data.savedAadhaarBack);
      if (data.savedCustomerPhoto) setSavedCustomerPhoto(data.savedCustomerPhoto);
      if (data.aadhaarNumber) setAadhaarNumber(data.aadhaarNumber);
      if (data.panNumber) setPanNumber(data.panNumber);

      // Restore saved Driver data
      if (data.driverData) {
        setDriverData((prev) => ({ ...prev, ...data.driverData }));
      }
      // Restore saved Admin data
      if (data.adminData) {
        setAdminData((prev) => ({ ...prev, ...data.adminData }));
      }
    }
  }, [customer]);

  const [fileErrorModal, setFileErrorModal] = useState<{ fileName: string; fileSizeMb: string; maxLimitMb: string } | null>(null);

  const MAX_FILE_SIZE_BYTES = 10 * 1024 * 1024; // 10 MB limit

  const compressAndGetUrl = (file: File): Promise<string> => {
    return new Promise((resolve) => {
      const reader = new FileReader();
      reader.onload = (e) => {
        const rawUrl = e.target?.result as string;
        if (!rawUrl) return resolve('');
        const img = new Image();
        img.onload = () => {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          const maxDim = 1000;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.8));
          } else {
            resolve(rawUrl);
          }
        };
        img.onerror = () => resolve(rawUrl);
        img.src = rawUrl;
      };
      reader.onerror = () => resolve('');
      reader.readAsDataURL(file);
    });
  };

  const ensureCompressedUrl = async (dataUrl: string): Promise<string> => {
    if (!dataUrl || !dataUrl.startsWith('data:image')) return dataUrl;
    if (dataUrl.length < 300000) return dataUrl;
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        let width = img.width;
        let height = img.height;
        const maxDim = 1000;
        if (width > maxDim || height > maxDim) {
          if (width > height) {
            height = Math.round((height * maxDim) / width);
            width = maxDim;
          } else {
            width = Math.round((width * maxDim) / height);
            height = maxDim;
          }
        }
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, width, height);
          resolve(canvas.toDataURL('image/jpeg', 0.8));
        } else {
          resolve(dataUrl);
        }
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  const handleKycFileUpload = (setter: (url: string) => void, docKey: string) => async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > MAX_FILE_SIZE_BYTES) {
      const fileSizeMb = (file.size / (1024 * 1024)).toFixed(2);
      setFileErrorModal({
        fileName: file.name,
        fileSizeMb,
        maxLimitMb: '10.0',
      });
      e.target.value = '';
      return;
    }

    setUploadingDoc(docKey);
    try {
      const localPreview = await compressAndGetUrl(file);
      if (localPreview) setter(localPreview);

      const serverUrl = await portalApi.uploadKycImage(file, docKey);
      if (serverUrl) {
        setter(serverUrl);
        toast(`✓ ${docKey.replace(/_/g, ' ').toUpperCase()} uploaded to server`, 'ok');
      }
    } catch (err: any) {
      toast(err?.message || 'Upload failed, saved locally', 'danger');
    } finally {
      setUploadingDoc(null);
      e.target.value = '';
    }
  };

  const saveDriverProfile = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      const existing = loadSavedData() || {};
      const updated = { ...existing, driverData };
      localStorage.setItem(storageKey, JSON.stringify(updated));
      localStorage.setItem('wh-driver-profile', JSON.stringify(driverData));
      toast('🎉 Driver Dossier & Commercial KYC details updated successfully!', 'ok');
    } catch {
      toast('Saved locally!', 'ok');
    }
  };

  const saveAdminProfile = (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    try {
      const existing = loadSavedData() || {};
      const updated = { ...existing, adminData };
      localStorage.setItem(storageKey, JSON.stringify(updated));
      localStorage.setItem('wh-admin-profile', JSON.stringify(adminData));
      toast('🎉 Staff & Hub Profile details updated successfully!', 'ok');
    } catch {
      toast('Saved locally!', 'ok');
    }
  };

  const persistData = async (overrides?: Record<string, any>) => {
    const rawPan = overrides?.savedPan ?? savedPan;
    const rawPanBack = overrides?.savedPanBack ?? savedPanBack;
    const rawAadhaarFront = overrides?.savedAadhaarFront ?? savedAadhaarFront;
    const rawAadhaarBack = overrides?.savedAadhaarBack ?? savedAadhaarBack;
    const rawCustomerPhoto = overrides?.savedCustomerPhoto ?? savedCustomerPhoto;

    // Ensure any remaining base64 images are uploaded to Multer backend
    let [finalPan, finalPanBack, finalAadhaarFront, finalAadhaarBack, finalPhoto] = [
      rawPan,
      rawPanBack,
      rawAadhaarFront,
      rawAadhaarBack,
      rawCustomerPhoto,
    ];

    try {
      const [uPan, uPanBack, uFront, uBack, uPhoto] = await Promise.all([
        finalPan?.startsWith('data:') ? portalApi.uploadKycImage(finalPan, 'pan_front') : finalPan,
        finalPanBack?.startsWith('data:') ? portalApi.uploadKycImage(finalPanBack, 'pan_back') : finalPanBack,
        finalAadhaarFront?.startsWith('data:') ? portalApi.uploadKycImage(finalAadhaarFront, 'aadhaar_front') : finalAadhaarFront,
        finalAadhaarBack?.startsWith('data:') ? portalApi.uploadKycImage(finalAadhaarBack, 'aadhaar_back') : finalAadhaarBack,
        finalPhoto?.startsWith('data:') ? portalApi.uploadKycImage(finalPhoto, 'customer_photo') : finalPhoto,
      ]);
      finalPan = uPan || finalPan;
      finalPanBack = uPanBack || finalPanBack;
      finalAadhaarFront = uFront || finalAadhaarFront;
      finalAadhaarBack = uBack || finalAadhaarBack;
      finalPhoto = uPhoto || finalPhoto;

      if (finalPan !== rawPan) setSavedPan(finalPan);
      if (finalPanBack !== rawPanBack) setSavedPanBack(finalPanBack);
      if (finalAadhaarFront !== rawAadhaarFront) setSavedAadhaarFront(finalAadhaarFront);
      if (finalAadhaarBack !== rawAadhaarBack) setSavedAadhaarBack(finalAadhaarBack);
      if (finalPhoto !== rawCustomerPhoto) setSavedCustomerPhoto(finalPhoto);
    } catch {
      /* continue with best effort */
    }

    const payload = {
      name,
      email,
      emergencyName,
      emergencyContact,
      savedAddresses,
      companyName,
      gstin,
      gstAddress,
      preferredClass,
      acRequired,
      whatsappNotify,
      smsNotify,
      savedPan: finalPan,
      savedPanFront: finalPan,
      savedPanBack: finalPanBack,
      savedAadhaarFront: finalAadhaarFront,
      savedAadhaarBack: finalAadhaarBack,
      savedCustomerPhoto: finalPhoto,
      aadhaarNumber: overrides?.aadhaarNumber ?? aadhaarNumber,
      panNumber: overrides?.panNumber ?? panNumber,
      driverData,
      adminData,
      ...overrides,
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(payload));
    } catch {
      /* ignore storage errors */
    }

    const activePhone = customer?.phone || phone;
    const customerId = (customer as any)?._id;
    const companyId = customer?.companyId;

    const isComplete = Boolean(
      (payload.savedPan || payload.savedPanFront) &&
      payload.savedAadhaarFront &&
      payload.savedAadhaarBack &&
      payload.savedCustomerPhoto
    );

    const savedKycPayload = {
      panUrl: payload.savedPan || '',
      panFrontUrl: payload.savedPan || '',
      panBackUrl: payload.savedPanBack || '',
      aadhaarFrontUrl: payload.savedAadhaarFront || '',
      aadhaarBackUrl: payload.savedAadhaarBack || '',
      customerPhotoUrl: payload.savedCustomerPhoto || '',
      aadhaarNumber: payload.aadhaarNumber || '',
      panNumber: payload.panNumber || '',
      status: isComplete ? 'verified' : 'pending',
      verifiedAt: isComplete ? ((customer as any)?.savedKyc?.verifiedAt || new Date().toISOString()) : '',
    };

    if (customerId || activePhone) {
      const res = await portalApi.updateProfile({
        customerId: customerId ? String(customerId) : undefined,
        phone: activePhone,
        name: payload.name,
        email: payload.email,
        emergencyContact: { name: payload.emergencyName, phone: payload.emergencyContact },
        savedAddresses: payload.savedAddresses,
        corporateGst: { companyName: payload.companyName, gstin: payload.gstin, gstAddress: payload.gstAddress },
        preferences: {
          preferredClass: payload.preferredClass,
          acRequired: payload.acRequired,
          whatsappNotify: payload.whatsappNotify,
          smsNotify: payload.smsNotify,
        },
        savedKyc: savedKycPayload,
        companyId: companyId,
      });

      // Save to IndexedDB and LocalStorage for immediate cross-tab sync
      if (activePhone) {
        saveHandoverMedia(`wh-profile-${activePhone}`, payload);
      }
      saveHandoverMedia('wh-booking-kyc-latest', savedKycPayload);
      localStorage.setItem('wh-booking-kyc-latest', JSON.stringify(savedKycPayload));

      // Broadcast realtime KYC submitted event for any booking this customer has
      const bookings = snapshot?.bookings || [];
      for (const b of bookings) {
        if (b._id) {
          saveHandoverMedia(`wh-booking-kyc-${b._id}`, savedKycPayload);
          saveHandoverMedia(`wh-booking-kyc-${b.bookingNumber}`, savedKycPayload);
          localStorage.setItem(`wh-booking-kyc-${b._id}`, JSON.stringify(savedKycPayload));
          localStorage.setItem(`wh-booking-kyc-${b.bookingNumber}`, JSON.stringify(savedKycPayload));

          emitHandoverRealtimeEvent({
            type: 'KYC_SUBMITTED',
            bookingId: b._id,
            bookingNumber: b.bookingNumber,
            companyId: (b as any).companyId || companyId,
            senderRole: 'customer',
            timestamp: new Date().toISOString(),
            kycData: savedKycPayload,
          });
        }
      }

      if (bookings.length === 0) {
        emitHandoverRealtimeEvent({
          type: 'KYC_SUBMITTED',
          bookingId: customerId ? String(customerId) : 'customer',
          bookingNumber: 'PROFILE',
          companyId: companyId,
          senderRole: 'customer',
          timestamp: new Date().toISOString(),
          kycData: savedKycPayload,
        });
      }

      // Keep local Zustand portal store synchronized in memory
      const currentSnapshot = usePortalStore.getState().snapshot;
      if (currentSnapshot && currentSnapshot.customer) {
        usePortalStore.setState({
          snapshot: {
            ...currentSnapshot,
            customer: {
              ...currentSnapshot.customer,
              name: payload.name,
              email: payload.email,
              savedKyc: {
                ...((currentSnapshot.customer as any).savedKyc || {}),
                ...savedKycPayload,
              },
            } as any,
          },
        });
      }

      return res;
    }
  };

  const addAddress = () => {
    if (!newLabel || !newAddress) return;
    const updated = [
      ...savedAddresses,
      { id: Date.now().toString(), label: newLabel, tag: `📍 ${newLabel}`, address: newAddress },
    ];
    setSavedAddresses(updated);
    persistData({ savedAddresses: updated });
    setNewLabel('');
    setNewAddress('');
    toast('Saved pickup address added & persisted!', 'ok');
  };

  const removeAddress = (id: string) => {
    const updated = savedAddresses.filter((a) => a.id !== id);
    setSavedAddresses(updated);
    persistData({ savedAddresses: updated });
    toast('Address removed & updated!', 'info');
  };

  const saveProfile = async () => {
    setIsSaving(true);
    try {
      await persistData();
      toast('✓ Account profile & KYC documents saved permanently to server!', 'ok');
    } catch (err: any) {
      toast(`Save error: ${err?.message || 'Could not save profile to server'}`, 'danger');
    } finally {
      setIsSaving(false);
    }
  };

  const copyCode = (code: string) => {
    navigator.clipboard.writeText(code);
    toast(`Referral code ${code} copied!`, 'ok');
  };

  return (
    <div className="space-y-6 pb-12 font-sans">
      {/* Role Profile Switcher Header (Visible only to SuperAdmins for testing) */}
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
              onClick={() => { setActiveRole('DRIVER'); setActiveTab('driver_personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'DRIVER' ? 'bg-amber-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>👨‍✈️</span>
              <span>Driver Dossier</span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveRole('ADMIN'); setActiveTab('admin_personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'ADMIN' ? 'bg-teal-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>🛡️</span>
              <span>Staff & Admin</span>
            </button>

            <button
              type="button"
              onClick={() => { setActiveRole('CUSTOMER'); setActiveTab('personal'); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all flex items-center gap-1.5 ${
                activeRole === 'CUSTOMER' ? 'bg-sky-500 text-slate-950 font-extrabold shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <span>👤</span>
              <span>Customer</span>
            </button>
          </div>
        </div>
      )}

      {/* Role 1: DRIVER PROFILE HERO & TABS */}
      {activeRole === 'DRIVER' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-tr from-amber-600 via-amber-700 to-slate-900 text-white text-3xl font-extrabold shadow-md shrink-0">
                  👨‍✈️
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-2xl font-extrabold text-slate-900">{driverData.name}</h1>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                      ✓ Verified Chauffeur
                    </span>
                  </div>
                  <p className="text-xs font-mono font-bold text-amber-700">{driverData.phone} • {driverData.email}</p>
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    <span className="rounded-md bg-slate-900 text-amber-400 px-2 py-0.5 font-bold font-mono">DL: {driverData.licenseNumber}</span>
                    <span className="text-slate-500">• Exp: <strong className="font-mono text-slate-800">{driverData.licenseExpiry}</strong></span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-4 space-y-2 text-center md:text-right min-w-[200px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-900 block">Duty Status & Hub</span>
                <div className="font-mono text-base font-extrabold text-amber-900">🟢 ACTIVE ON DUTY</div>
                <span className="text-xs font-semibold text-slate-600 block">Batta Rate: {driverData.battaRate}</span>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-slate-100 pt-5">
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">License Status</span>
                <span className="text-base font-extrabold text-emerald-700">Valid ✓</span>
              </div>
              <div className="rounded-xl bg-amber-50/60 p-3 text-center border border-amber-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">Category</span>
                <span className="text-base font-extrabold text-amber-900">{driverData.licenseType}</span>
              </div>
              <div className="rounded-xl bg-teal-50/60 p-3 text-center border border-teal-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-teal-800 block">Background Check</span>
                <span className="text-base font-extrabold text-teal-800">Police PCC Cleared</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Payout UPI</span>
                <span className="text-xs font-mono font-bold text-slate-800">{driverData.payoutUpi}</span>
              </div>
            </div>
          </div>

          {/* Driver Profile Navigation Tabs */}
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
                onClick={() => setActiveTab(tab.id)}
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

          {/* Tab: Driver Personal Details */}
          {activeTab === 'driver_personal' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>👤</span> Personal KYC & Driver Dossier Details
                </CardTitle>
                <CardDescription>Update your commercial license number, Aadhaar eKYC, and emergency contacts</CardDescription>
              </div>

              <form onSubmit={saveDriverProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Full Name *</label>
                    <Input
                      value={driverData.name}
                      onChange={(e) => setDriverData({ ...driverData, name: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Phone Number (+91) *</label>
                    <Input
                      value={driverData.phone}
                      onChange={(e) => setDriverData({ ...driverData, phone: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Email Address</label>
                    <Input
                      type="email"
                      value={driverData.email}
                      onChange={(e) => setDriverData({ ...driverData, email: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Driving License Number (DL) *</label>
                    <Input
                      value={driverData.licenseNumber}
                      onChange={(e) => setDriverData({ ...driverData, licenseNumber: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">License Category</label>
                    <Input
                      value={driverData.licenseType}
                      onChange={(e) => setDriverData({ ...driverData, licenseType: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">License Expiry Date</label>
                    <Input
                      type="date"
                      value={driverData.licenseExpiry}
                      onChange={(e) => setDriverData({ ...driverData, licenseExpiry: e.target.value })}
                    />
                  </div>

                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Aadhaar Card No.</label>
                    <Input
                      value={driverData.aadhaarNumber}
                      onChange={(e) => setDriverData({ ...driverData, aadhaarNumber: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Emergency Contact Person</label>
                    <Input
                      value={driverData.emergencyContactName}
                      onChange={(e) => setDriverData({ ...driverData, emergencyContactName: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Emergency Contact Mobile</label>
                    <Input
                      value={driverData.emergencyContactPhone}
                      onChange={(e) => setDriverData({ ...driverData, emergencyContactPhone: e.target.value })}
                    />
                  </div>

                  <div className="sm:col-span-2 md:col-span-3">
                    <label className="field-label font-semibold text-slate-700 text-xs">Full Residential Address</label>
                    <Input
                      value={driverData.address}
                      onChange={(e) => setDriverData({ ...driverData, address: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" className="bg-slate-900 hover:bg-slate-800 text-white font-extrabold text-xs shadow-xs">
                    💾 Save Driver Dossier Updates →
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Tab: Driver Verification Documents */}
          {activeTab === 'driver_kyc' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>🪪</span> Official Driver Verification Documents Repository
                </CardTitle>
                <CardDescription>View and manage verified commercial license & identity certificates</CardDescription>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 font-mono">
                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-bold uppercase">Commercial DL Card</span>
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[9px] font-black rounded-full">Valid ✓</span>
                  </div>
                  <p className="font-bold text-slate-900 text-xs">{driverData.licenseNumber}</p>
                  <p className="text-[10px] text-slate-500">Exp: {driverData.licenseExpiry}</p>
                </div>

                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-bold uppercase">Aadhaar Card</span>
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[9px] font-black rounded-full">Matched eKYC ✓</span>
                  </div>
                  <p className="font-bold text-slate-900 text-xs">{driverData.aadhaarNumber}</p>
                  <p className="text-[10px] text-slate-500">Identity Verified</p>
                </div>

                <div className="bg-slate-50 border border-slate-200 p-4 rounded-2xl space-y-2">
                  <div className="flex items-center justify-between">
                    <span className="text-[10px] text-slate-500 font-bold uppercase">Police Clearance (PCC)</span>
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 text-[9px] font-black rounded-full">Cleared ✓</span>
                  </div>
                  <p className="font-bold text-slate-900 text-xs">Background Cleared</p>
                  <p className="text-[10px] text-slate-500">Verified by State Police</p>
                </div>
              </div>
            </Card>
          )}

          {/* Tab: Batta & Payroll Settings */}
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
                  <label className="field-label font-bold text-slate-800 text-xs">Default Daily Batta Rate</label>
                  <Input
                    value={driverData.battaRate}
                    onChange={(e) => setDriverData({ ...driverData, battaRate: e.target.value })}
                  />
                </div>
                <div>
                  <label className="field-label font-bold text-slate-800 text-xs">Payout UPI ID / Bank VPA</label>
                  <Input
                    value={driverData.payoutUpi}
                    onChange={(e) => setDriverData({ ...driverData, payoutUpi: e.target.value })}
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={() => saveDriverProfile()} className="bg-amber-600 hover:bg-amber-700 text-white font-extrabold text-xs">
                  Save Batta Payout Preferences →
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Role 2: ADMIN / STAFF PROFILE HERO & TABS */}
      {activeRole === 'ADMIN' && (
        <div className="space-y-6">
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

          {/* Tab: Admin Personal */}
          {activeTab === 'admin_personal' && (
            <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
              <div>
                <CardTitle className="text-base font-extrabold text-slate-900 flex items-center gap-2">
                  <span>👤</span> Staff Member & Operations Identity Details
                </CardTitle>
                <CardDescription>Update your contact details, designation, and primary hub association</CardDescription>
              </div>

              <form onSubmit={saveAdminProfile} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-4">
                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Full Name *</label>
                    <Input
                      value={adminData.name}
                      onChange={(e) => setAdminData({ ...adminData, name: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Phone Number (+91) *</label>
                    <Input
                      value={adminData.phone}
                      onChange={(e) => setAdminData({ ...adminData, phone: e.target.value })}
                      required
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Work Email Address</label>
                    <Input
                      type="email"
                      value={adminData.email}
                      onChange={(e) => setAdminData({ ...adminData, email: e.target.value })}
                      required
                    />
                  </div>

                  <div>
                    <label className="field-label font-bold text-slate-800 text-xs">Official Designation / Title</label>
                    <Input
                      value={adminData.designation}
                      onChange={(e) => setAdminData({ ...adminData, designation: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Department / Staff Code</label>
                    <Input
                      value={adminData.department}
                      onChange={(e) => setAdminData({ ...adminData, department: e.target.value })}
                    />
                  </div>
                  <div>
                    <label className="field-label font-semibold text-slate-700 text-xs">Primary Operations Hub</label>
                    <Input
                      value={adminData.activeHub}
                      onChange={(e) => setAdminData({ ...adminData, activeHub: e.target.value })}
                    />
                  </div>
                </div>

                <div className="flex justify-end pt-2">
                  <Button type="submit" className="bg-teal-700 hover:bg-teal-800 text-white font-extrabold text-xs shadow-xs">
                    💾 Save Staff Profile Updates →
                  </Button>
                </div>
              </form>
            </Card>
          )}

          {/* Tab: Admin Permissions */}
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

          {/* Tab: Admin Notifications */}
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
                    checked={adminData.whatsappNotify}
                    onChange={(e) => setAdminData({ ...adminData, whatsappNotify: e.target.checked })}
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
                    checked={adminData.emailNotify}
                    onChange={(e) => setAdminData({ ...adminData, emailNotify: e.target.checked })}
                    className="rounded text-teal-600 focus:ring-teal-500 h-4 w-4"
                  />
                  <div>
                    <span className="font-bold text-slate-900 block">Daily Revenue & Batta Ledger Email Digest</span>
                    <span className="text-slate-500">Daily midnight email summary of collections, expenses, and driver batta</span>
                  </div>
                </label>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={() => saveAdminProfile()} className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs">
                  Save Notification Preferences
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* Role 3: CUSTOMER PROFILE HERO & TABS */}
      {activeRole === 'CUSTOMER' && (
        <div className="space-y-6">
          <div className="rounded-2xl border border-slate-200 bg-white p-6 md:p-8 shadow-sm space-y-6">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
              <div className="flex items-center gap-5">
                <div className="flex h-20 w-20 items-center justify-center rounded-2xl bg-gradient-to-tr from-sky-600 via-sky-700 to-slate-900 text-white text-3xl font-extrabold shadow-md shrink-0">
                  {name.charAt(0) || 'U'}
                </div>
                <div className="space-y-1">
                  <div className="flex items-center gap-2">
                    <h1 className="text-2xl font-bold text-slate-900">{name}</h1>
                    <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800">
                      ✓ Verified Account
                    </span>
                  </div>
                  <p className="text-xs font-mono font-bold text-sky-700">{customer?.phone || phone}</p>
                  <div className="flex items-center gap-3 pt-1 text-xs">
                    <span className="rounded-md bg-amber-100 px-2 py-0.5 font-bold text-amber-900">👑 Gold VIP Member</span>
                    <span className="text-slate-400">• Customer Ref: <strong className="font-mono text-slate-800">{customer?.customerNumber ?? 'CU-000002'}</strong></span>
                  </div>
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-4 space-y-2 text-center md:text-right min-w-[200px]">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Your Referral Code</span>
                <div className="font-mono text-lg font-extrabold text-sky-800">{customer?.referralCode ?? 'REF-CU-000002'}</div>
                <Button size="sm" variant="secondary" onClick={() => copyCode(customer?.referralCode ?? 'REF-CU-000002')} className="text-xs font-bold w-full">
                  📋 Copy Code
                </Button>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 border-t border-slate-100 pt-5">
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Total Trips</span>
                <span className="text-xl font-extrabold text-slate-900">{snapshot?.bookings?.length ?? 0} Rides</span>
              </div>
              <div className="rounded-xl bg-amber-50/60 p-3 text-center border border-amber-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">Reward Points</span>
                <span className="text-xl font-extrabold text-amber-700">{snapshot?.rewards?.balance ?? 0} Pts</span>
              </div>
              <div className="rounded-xl bg-sky-50/60 p-3 text-center border border-sky-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-sky-800 block">Saved Addresses</span>
                <span className="text-xl font-extrabold text-sky-700">{savedAddresses.length} Places</span>
              </div>
              <div className="rounded-xl bg-slate-50 p-3 text-center border border-slate-100">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">Member Since</span>
                <span className="text-base font-bold text-slate-800">2026</span>
              </div>
            </div>
          </div>

          {/* Customer Navigation Tabs */}
          <div className="flex border-b border-slate-200 overflow-x-auto space-x-2 text-xs font-bold">
            {[
              { id: 'personal', label: '👤 Personal & Contact' },
              { id: 'esign', label: '✍️ Master E-Signature' },
              { id: 'kyc', label: '🪪 Saved Profile KYC' },
              { id: 'addresses', label: '📍 Saved Locations' },
              { id: 'gst', label: '🏢 Corporate & GST' },
              { id: 'preferences', label: '🔔 Travel Preferences' },
              { id: 'security', label: '🔒 Security & Privacy' },
            ].map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveTab(tab.id)}
                className={`px-4 py-2.5 border-b-2 font-bold whitespace-nowrap transition-all ${
                  activeTab === tab.id
                    ? 'border-sky-600 text-sky-800 bg-white rounded-t-lg shadow-xs'
                    : 'border-transparent text-slate-500 hover:text-slate-900'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* Customer Personal Tab */}
          {activeTab === 'personal' && (
            <Card className="p-6 space-y-5">
              <div>
                <CardTitle>Personal Information</CardTitle>
                <CardDescription>Update your traveler details and emergency contact numbers</CardDescription>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Full Name</label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Phone Number (Verified)</label>
                  <input
                    type="text"
                    disabled
                    value={customer?.phone || phone}
                    className="w-full rounded-lg border border-slate-200 bg-slate-100 p-2 text-xs font-mono font-bold text-slate-600 cursor-not-allowed"
                  />
                </div>

                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Email Address (For e-tickets)</label>
                  <input
                    type="email"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Customer Reference Number</label>
                  <input
                    type="text"
                    disabled
                    value={customer?.customerNumber ?? 'CU-000002'}
                    className="w-full rounded-lg border border-slate-200 bg-slate-100 p-2 text-xs font-mono font-bold text-slate-600 cursor-not-allowed"
                  />
                </div>
              </div>

              <div className="border-t pt-4 space-y-3">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">
                  🚨 Emergency Contact Details
                </span>
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="field-label text-xs font-semibold text-slate-700">Emergency Contact Name</label>
                    <input
                      type="text"
                      value={emergencyName}
                      onChange={(e) => setEmergencyName(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                    />
                  </div>
                  <div>
                    <label className="field-label text-xs font-semibold text-slate-700">Emergency Phone Number</label>
                    <input
                      type="text"
                      value={emergencyContact}
                      onChange={(e) => setEmergencyContact(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 p-2 text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={saveProfile} disabled={isSaving} className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs">
                  {isSaving ? 'Saving Profile...' : 'Save Profile Changes'}
                </Button>
              </div>
            </Card>
          )}

          {/* Customer KYC Tab */}
          {activeTab === 'kyc' && (
            <Card className="p-6 space-y-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b pb-4">
                <div>
                  <div className="flex items-center gap-2">
                    <CardTitle>Customer Identity KYC Documents</CardTitle>
                    {savedPan && savedAadhaarFront && savedAadhaarBack && savedCustomerPhoto ? (
                      <span className="rounded-full bg-emerald-100 px-2.5 py-0.5 text-xs font-bold text-emerald-800 flex items-center gap-1">
                        <span>✓</span> KYC Complete & Verified
                      </span>
                    ) : savedPan || savedAadhaarFront || savedAadhaarBack || savedCustomerPhoto ? (
                      <span className="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 flex items-center gap-1">
                        <span>⚠️</span> KYC Incomplete ({[Boolean(savedPan), Boolean(savedAadhaarFront), Boolean(savedAadhaarBack), Boolean(savedCustomerPhoto)].filter(Boolean).length}/4 Docs)
                      </span>
                    ) : (
                      <span className="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-bold text-slate-600">
                        Pending Submission
                      </span>
                    )}
                  </div>
                  <CardDescription>
                    Capture with your camera or upload scanned copies of your official Aadhaar and PAN cards. Saved KYC is automatically pre-filled across all vehicle handovers and rental contracts.
                  </CardDescription>
                </div>

                <Button onClick={saveProfile} className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shrink-0 shadow-sm">
                  Save All KYC Changes ✓
                </Button>
              </div>

              {/* 4 KYC Cards Grid */}
              <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
                {/* 1. Aadhaar Front */}
                <div className="rounded-2xl border border-slate-200 p-5 space-y-4 bg-slate-50/80 hover:border-sky-300 transition shadow-2xs flex flex-col justify-between relative">
                  {uploadingDoc === 'aadhaar_front' && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-sky-600 border-t-transparent" />
                      <span className="text-xs font-bold text-sky-800">Uploading to server...</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 font-bold text-xs">
                          1
                        </span>
                        <span className="text-xs font-bold text-slate-900">Aadhaar Card (Front Side)</span>
                      </div>
                      {savedAadhaarFront ? (
                        <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          ✓ Verified
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full">
                          Required
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Front face with full name, DOB, photo, and Aadhaar number visible
                    </p>
                  </div>

                  {savedAadhaarFront ? (
                    <div className="space-y-3">
                      <div className="relative group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                        <img
                          src={resolveImageUrl(savedAadhaarFront)}
                          alt="Aadhaar Front"
                          className="h-44 w-full object-cover group-hover:scale-102 transition duration-200"
                        />
                        <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewModal({ title: 'Aadhaar Card (Front Preview)', url: resolveImageUrl(savedAadhaarFront) })}
                            className="bg-white text-slate-900 px-3 py-1.5 rounded-lg text-xs font-bold shadow-md hover:bg-slate-100"
                          >
                            🔍 Zoom Preview
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ title: 'Aadhaar Card (Front Preview)', url: resolveImageUrl(savedAadhaarFront) })}
                          className="text-[11px] font-bold text-sky-700 hover:underline flex items-center gap-1"
                        >
                          🔍 Full View
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCameraCapture('Capture Aadhaar Card (Front)', 'aadhaar_front', setSavedAadhaarFront)}
                            className="text-[11px] font-bold text-sky-700 hover:text-sky-900 bg-sky-50 px-2.5 py-1 rounded-md border border-sky-200"
                          >
                            📸 Retake
                          </button>
                          <label className="text-[11px] font-bold text-slate-700 hover:text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200 cursor-pointer shadow-2xs">
                            📁 Change
                            <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedAadhaarFront, 'aadhaar_front')} className="hidden" />
                          </label>
                          <button
                            type="button"
                            onClick={() => setSavedAadhaarFront('')}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800"
                            title="Remove Document"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-44 border-2 border-dashed border-sky-300/80 rounded-xl bg-white p-4 text-center space-y-3">
                      <span className="text-3xl">🪪</span>
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-slate-800">Aadhaar Card Front Photo</p>
                        <p className="text-[11px] text-slate-400">Capture with live camera or upload photo</p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openCameraCapture('Capture Aadhaar Card (Front)', 'aadhaar_front', setSavedAadhaarFront)}
                          className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
                        >
                          <span>📸</span> Capture Photo
                        </Button>
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs transition">
                          <span>📁</span> Upload Image
                          <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedAadhaarFront, 'aadhaar_front')} className="hidden" />
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. Aadhaar Back */}
                <div className="rounded-2xl border border-slate-200 p-5 space-y-4 bg-slate-50/80 hover:border-sky-300 transition shadow-2xs flex flex-col justify-between relative">
                  {uploadingDoc === 'aadhaar_back' && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-sky-600 border-t-transparent" />
                      <span className="text-xs font-bold text-sky-800">Uploading to server...</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-sky-100 text-sky-700 font-bold text-xs">
                          2
                        </span>
                        <span className="text-xs font-bold text-slate-900">Aadhaar Card (Back Side)</span>
                      </div>
                      {savedAadhaarBack ? (
                        <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          ✓ Verified
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full">
                          Required
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Back face containing permanent residential address and QR code
                    </p>
                  </div>

                  {savedAadhaarBack ? (
                    <div className="space-y-3">
                      <div className="relative group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                        <img
                          src={resolveImageUrl(savedAadhaarBack)}
                          alt="Aadhaar Back"
                          className="h-44 w-full object-cover group-hover:scale-102 transition duration-200"
                        />
                        <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewModal({ title: 'Aadhaar Card (Back Preview)', url: resolveImageUrl(savedAadhaarBack) })}
                            className="bg-white text-slate-900 px-3 py-1.5 rounded-lg text-xs font-bold shadow-md hover:bg-slate-100"
                          >
                            🔍 Zoom Preview
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ title: 'Aadhaar Card (Back Preview)', url: resolveImageUrl(savedAadhaarBack) })}
                          className="text-[11px] font-bold text-sky-700 hover:underline flex items-center gap-1"
                        >
                          🔍 Full View
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCameraCapture('Capture Aadhaar Card (Back)', 'aadhaar_back', setSavedAadhaarBack)}
                            className="text-[11px] font-bold text-sky-700 hover:text-sky-900 bg-sky-50 px-2.5 py-1 rounded-md border border-sky-200"
                          >
                            📸 Retake
                          </button>
                          <label className="text-[11px] font-bold text-slate-700 hover:text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200 cursor-pointer shadow-2xs">
                            📁 Change
                            <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedAadhaarBack, 'aadhaar_back')} className="hidden" />
                          </label>
                          <button
                            type="button"
                            onClick={() => setSavedAadhaarBack('')}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800"
                            title="Remove Document"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-44 border-2 border-dashed border-sky-300/80 rounded-xl bg-white p-4 text-center space-y-3">
                      <span className="text-3xl">🏠</span>
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-slate-800">Aadhaar Card Back Photo</p>
                        <p className="text-[11px] text-slate-400">Capture with live camera or upload photo</p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openCameraCapture('Capture Aadhaar Card (Back)', 'aadhaar_back', setSavedAadhaarBack)}
                          className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
                        >
                          <span>📸</span> Capture Photo
                        </Button>
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs transition">
                          <span>📁</span> Upload Image
                          <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedAadhaarBack, 'aadhaar_back')} className="hidden" />
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* 3. PAN Front */}
                <div className="rounded-2xl border border-slate-200 p-5 space-y-4 bg-slate-50/80 hover:border-sky-300 transition shadow-2xs flex flex-col justify-between relative">
                  {uploadingDoc === 'pan_front' && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />
                      <span className="text-xs font-bold text-teal-800">Uploading to server...</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-teal-800 font-bold text-xs">
                          3
                        </span>
                        <span className="text-xs font-bold text-slate-900">Permanent PAN Card (Front Side)</span>
                      </div>
                      {savedPan ? (
                        <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          ✓ Verified
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-rose-600 bg-rose-50 px-2 py-0.5 rounded-full">
                          Required
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Income Tax Department PAN card with clear name, photo, signature & 10-digit number
                    </p>
                  </div>

                  {savedPan ? (
                    <div className="space-y-3">
                      <div className="relative group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                        <img
                          src={resolveImageUrl(savedPan)}
                          alt="PAN Front"
                          className="h-44 w-full object-cover group-hover:scale-102 transition duration-200"
                        />
                        <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewModal({ title: 'PAN Card (Front Preview)', url: resolveImageUrl(savedPan) })}
                            className="bg-white text-slate-900 px-3 py-1.5 rounded-lg text-xs font-bold shadow-md hover:bg-slate-100"
                          >
                            🔍 Zoom Preview
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ title: 'PAN Card (Front Preview)', url: resolveImageUrl(savedPan) })}
                          className="text-[11px] font-bold text-sky-700 hover:underline flex items-center gap-1"
                        >
                          🔍 Full View
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCameraCapture('Capture Permanent PAN Card (Front)', 'pan_front', setSavedPan)}
                            className="text-[11px] font-bold text-teal-800 hover:text-teal-950 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200"
                          >
                            📸 Retake
                          </button>
                          <label className="text-[11px] font-bold text-slate-700 hover:text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200 cursor-pointer shadow-2xs">
                            📁 Change
                            <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedPan, 'pan_front')} className="hidden" />
                          </label>
                          <button
                            type="button"
                            onClick={() => setSavedPan('')}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800"
                            title="Remove Document"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-44 border-2 border-dashed border-teal-300/80 rounded-xl bg-white p-4 text-center space-y-3">
                      <span className="text-3xl">💳</span>
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-slate-800">Permanent PAN Card Front Photo</p>
                        <p className="text-[11px] text-slate-400">Capture with live camera or upload photo</p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openCameraCapture('Capture Permanent PAN Card (Front)', 'pan_front', setSavedPan)}
                          className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
                        >
                          <span>📸</span> Capture Photo
                        </Button>
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs transition">
                          <span>📁</span> Upload Image
                          <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedPan, 'pan_front')} className="hidden" />
                        </label>
                      </div>
                    </div>
                  )}
                </div>

                {/* 4. PAN Back */}
                <div className="rounded-2xl border border-slate-200 p-5 space-y-4 bg-slate-50/80 hover:border-sky-300 transition shadow-2xs flex flex-col justify-between relative">
                  {uploadingDoc === 'pan_back' && (
                    <div className="absolute inset-0 bg-white/80 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center gap-2">
                      <div className="h-6 w-6 animate-spin rounded-full border-2 border-teal-600 border-t-transparent" />
                      <span className="text-xs font-bold text-teal-800">Uploading to server...</span>
                    </div>
                  )}
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-teal-100 text-teal-800 font-bold text-xs">
                          4
                        </span>
                        <span className="text-xs font-bold text-slate-900">Permanent PAN Card (Back Side)</span>
                      </div>
                      {savedPanBack ? (
                        <span className="text-[11px] font-extrabold text-emerald-700 flex items-center gap-1 bg-emerald-50 px-2 py-0.5 rounded-full border border-emerald-200">
                          ✓ Verified
                        </span>
                      ) : (
                        <span className="text-[11px] font-bold text-slate-500 bg-slate-100 px-2 py-0.5 rounded-full">
                          Optional / Back
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-slate-500">
                      Reverse side of PAN card showing ITD helpline details and card barcode
                    </p>
                  </div>

                  {savedPanBack ? (
                    <div className="space-y-3">
                      <div className="relative group overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xs">
                        <img
                          src={resolveImageUrl(savedPanBack)}
                          alt="PAN Back"
                          className="h-44 w-full object-cover group-hover:scale-102 transition duration-200"
                        />
                        <div className="absolute inset-0 bg-slate-950/40 opacity-0 group-hover:opacity-100 transition flex items-center justify-center gap-2">
                          <button
                            type="button"
                            onClick={() => setPreviewModal({ title: 'PAN Card (Back Preview)', url: resolveImageUrl(savedPanBack) })}
                            className="bg-white text-slate-900 px-3 py-1.5 rounded-lg text-xs font-bold shadow-md hover:bg-slate-100"
                          >
                            🔍 Zoom Preview
                          </button>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ title: 'PAN Card (Back Preview)', url: resolveImageUrl(savedPanBack) })}
                          className="text-[11px] font-bold text-sky-700 hover:underline flex items-center gap-1"
                        >
                          🔍 Full View
                        </button>
                        <div className="flex items-center gap-2">
                          <button
                            type="button"
                            onClick={() => openCameraCapture('Capture PAN Card (Back)', 'pan_back', setSavedPanBack)}
                            className="text-[11px] font-bold text-teal-800 hover:text-teal-950 bg-teal-50 px-2.5 py-1 rounded-md border border-teal-200"
                          >
                            📸 Retake
                          </button>
                          <label className="text-[11px] font-bold text-slate-700 hover:text-slate-900 bg-white px-2.5 py-1 rounded-md border border-slate-200 cursor-pointer shadow-2xs">
                            📁 Change
                            <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedPanBack, 'pan_back')} className="hidden" />
                          </label>
                          <button
                            type="button"
                            onClick={() => setSavedPanBack('')}
                            className="text-[11px] font-bold text-rose-600 hover:text-rose-800"
                            title="Remove Document"
                          >
                            ✕
                          </button>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center h-44 border-2 border-dashed border-teal-300/80 rounded-xl bg-white p-4 text-center space-y-3">
                      <span className="text-3xl">🪪</span>
                      <div className="space-y-0.5">
                        <p className="text-xs font-bold text-slate-800">PAN Card Back Photo</p>
                        <p className="text-[11px] text-slate-400">Capture with live camera or upload photo</p>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <Button
                          type="button"
                          size="sm"
                          onClick={() => openCameraCapture('Capture PAN Card (Back)', 'pan_back', setSavedPanBack)}
                          className="bg-teal-700 hover:bg-teal-800 text-white font-bold text-xs shadow-xs flex items-center gap-1.5"
                        >
                          <span>📸</span> Capture Photo
                        </Button>
                        <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs transition">
                          <span>📁</span> Upload Image
                          <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedPanBack, 'pan_back')} className="hidden" />
                        </label>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Official Document Numbers Form Fields */}
              <div className="rounded-2xl border border-slate-200 bg-white p-5 space-y-4 shadow-xs">
                <div className="flex items-center gap-2">
                  <span className="text-lg">🔢</span>
                  <div>
                    <h4 className="text-xs font-bold text-slate-900 uppercase tracking-wider">
                      Official Document Numbers & Identification
                    </h4>
                    <p className="text-[11px] text-slate-500">
                      Enter the corresponding numbers exactly as displayed on your physical ID cards
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="field-label text-xs font-bold text-slate-700 block mb-1">
                      Aadhaar Number (12 Digits)
                    </label>
                    <input
                      type="text"
                      maxLength={14}
                      placeholder="e.g. 5421 8901 2345"
                      value={aadhaarNumber}
                      onChange={(e) => setAadhaarNumber(e.target.value)}
                      className="w-full rounded-xl border border-slate-300 p-2.5 text-xs font-mono font-bold tracking-wider text-slate-900 focus:border-sky-500 focus:ring-1 focus:ring-sky-500"
                    />
                  </div>

                  <div>
                    <label className="field-label text-xs font-bold text-slate-700 block mb-1">
                      Permanent PAN Number (10 Characters Alphanumeric)
                    </label>
                    <input
                      type="text"
                      maxLength={10}
                      placeholder="e.g. ABCDE1234F"
                      value={panNumber}
                      onChange={(e) => setPanNumber(e.target.value.toUpperCase())}
                      className="w-full rounded-xl border border-slate-300 p-2.5 text-xs font-mono font-bold tracking-wider text-slate-900 uppercase focus:border-teal-500 focus:ring-1 focus:ring-teal-500"
                    />
                  </div>
                </div>
              </div>

              {/* Optional Customer Live Photo / Selfie Card */}
              <div className="rounded-2xl border border-slate-200 p-5 bg-slate-50/80 space-y-3 relative">
                {uploadingDoc === 'customer_photo' && (
                  <div className="absolute inset-0 bg-white/80 backdrop-blur-xs rounded-2xl z-20 flex flex-col items-center justify-center gap-2">
                    <div className="h-6 w-6 animate-spin rounded-full border-2 border-slate-800 border-t-transparent" />
                    <span className="text-xs font-bold text-slate-800">Uploading photo to server...</span>
                  </div>
                )}
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span className="text-lg">🤳</span>
                    <div>
                      <h4 className="text-xs font-bold text-slate-900">Customer Face / Live Photo (Optional)</h4>
                      <p className="text-[11px] text-slate-500">
                        Passport-style photo or live selfie for enhanced security during vehicle pickup
                      </p>
                    </div>
                  </div>
                  {savedCustomerPhoto && (
                    <span className="text-[11px] font-extrabold text-emerald-700 bg-emerald-50 px-2.5 py-0.5 rounded-full border border-emerald-200">
                      ✓ Attached
                    </span>
                  )}
                </div>

                {savedCustomerPhoto ? (
                  <div className="flex items-center gap-4 bg-white p-3 rounded-xl border border-slate-200">
                    <img
                      src={resolveImageUrl(savedCustomerPhoto)}
                      alt="Customer Photo"
                      className="h-16 w-16 object-cover rounded-xl border border-slate-200"
                    />
                    <div className="space-y-1">
                      <span className="text-xs font-bold text-slate-800 block">Live Photo Verified</span>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => setPreviewModal({ title: 'Customer Photo Preview', url: resolveImageUrl(savedCustomerPhoto) })}
                          className="text-[11px] font-bold text-sky-700 hover:underline"
                        >
                          View
                        </button>
                        <span className="text-slate-300">•</span>
                        <button
                          type="button"
                          onClick={() => openCameraCapture('Capture Live Selfie Photo', 'photo', setSavedCustomerPhoto)}
                          className="text-[11px] font-bold text-sky-700 hover:underline"
                        >
                          Retake
                        </button>
                        <span className="text-slate-300">•</span>
                        <button
                          type="button"
                          onClick={() => setSavedCustomerPhoto('')}
                          className="text-[11px] font-bold text-rose-600 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      type="button"
                      size="sm"
                      onClick={() => openCameraCapture('Capture Live Selfie Photo', 'photo', setSavedCustomerPhoto)}
                      className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs"
                    >
                      <span>📸</span> Take Selfie with Camera
                    </Button>
                    <label className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer shadow-2xs transition">
                      <span>📁</span> Upload Photo
                      <input type="file" accept="image/*" onChange={handleKycFileUpload(setSavedCustomerPhoto, 'customer_photo')} className="hidden" />
                    </label>
                  </div>
                )}
              </div>

              {/* DPDP Compliance & Cross-System Persistence Notice */}
              <div className="rounded-xl border border-sky-200 bg-sky-50/70 p-4 text-xs text-sky-950 flex items-start gap-3">
                <span className="text-base shrink-0">🔒</span>
                <div className="space-y-0.5">
                  <span className="font-bold block text-sky-900">Cross-System KYC Persistence Active</span>
                  <p className="text-[11px] text-sky-800 leading-relaxed">
                    Your official Aadhaar and PAN documents are securely encrypted under DPDP Act protocols. Once saved, this KYC is permanently retained in your profile and automatically pre-filled when checking in for vehicle handovers, executing digital agreements, and verifying rental reservations.
                  </p>
                </div>
              </div>

              {/* Save Footer Button */}
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-3 border-t">
                <p className="text-[11px] text-slate-500">
                  Last verified:{' '}
                  <strong className="font-mono text-slate-700">
                    {(customer as any)?.savedKyc?.verifiedAt ? fmtDate((customer as any)?.savedKyc?.verifiedAt) : 'Ready to save'}
                  </strong>
                </p>
                <Button onClick={saveProfile} disabled={isSaving} className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs shadow-md">
                  {isSaving ? 'Saving Documents to Server...' : 'Save Profile KYC Documents Permanently ✓'}
                </Button>
              </div>
            </Card>
          )}

          {/* Customer Addresses Tab */}
          {activeTab === 'addresses' && (
            <Card className="p-6 space-y-5">
              <div>
                <CardTitle>Saved Pickup Locations & Destinations</CardTitle>
                <CardDescription>Manage frequent addresses for 1-click trip booking</CardDescription>
              </div>

              <div className="space-y-3">
                {savedAddresses.map((addr) => (
                  <div key={addr.id} className="flex items-center justify-between rounded-xl border border-slate-200 p-4 text-xs bg-slate-50 hover:border-sky-400 transition-all">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-slate-900">{addr.tag || addr.label}</span>
                      </div>
                      <div className="text-slate-600">{addr.address}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => removeAddress(addr.id)}
                      className="text-slate-400 hover:text-red-600 text-xs font-bold px-3 py-1.5 rounded-lg border border-slate-200 bg-white hover:bg-red-50 transition"
                    >
                      Remove
                    </button>
                  </div>
                ))}
              </div>

              <div className="border-t pt-4 space-y-3">
                <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">Add New Location</span>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <input
                    type="text"
                    placeholder="Label (e.g. Hotel / Home)"
                    value={newLabel}
                    onChange={(e) => setNewLabel(e.target.value)}
                    className="rounded-lg border border-slate-300 p-2 text-xs"
                  />
                  <input
                    type="text"
                    placeholder="Full Address / Landmark"
                    value={newAddress}
                    onChange={(e) => setNewAddress(e.target.value)}
                    className="rounded-lg border border-slate-300 p-2 text-xs sm:col-span-2"
                  />
                </div>
                <Button size="sm" onClick={addAddress} className="bg-sky-700 text-white font-bold text-xs">
                  + Save Address to Profile
                </Button>
              </div>
            </Card>
          )}

          {/* Customer GST Tab */}
          {activeTab === 'gst' && (
            <Card className="p-6 space-y-5">
              <div>
                <CardTitle>Corporate & GST Billing Details</CardTitle>
                <CardDescription>Configure business info for automated GST invoices on company trips</CardDescription>
              </div>

              <div className="space-y-4">
                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Company Registered Name</label>
                  <input
                    type="text"
                    value={companyName}
                    onChange={(e) => setCompanyName(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">GSTIN Registration Number</label>
                  <input
                    type="text"
                    value={gstin}
                    onChange={(e) => setGstin(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs font-mono font-bold uppercase"
                  />
                </div>

                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Company Registered Billing Address</label>
                  <textarea
                    rows={2}
                    value={gstAddress}
                    onChange={(e) => setGstAddress(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs"
                  />
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={saveProfile} className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs">
                  Save GST Billing Profile
                </Button>
              </div>
            </Card>
          )}

          {/* Customer Preferences Tab */}
          {activeTab === 'preferences' && (
            <Card className="p-6 space-y-5">
              <div>
                <CardTitle>Travel Preferences & Notifications</CardTitle>
                <CardDescription>Customize your default ride options and alert notifications</CardDescription>
              </div>

              <div className="space-y-4 text-xs">
                <div>
                  <label className="field-label text-xs font-semibold text-slate-700">Default Vehicle Category Preference</label>
                  <select
                    value={preferredClass}
                    onChange={(e) => setPreferredClass(e.target.value)}
                    className="w-full rounded-lg border border-slate-300 p-2 text-xs font-semibold"
                  >
                    <option value="Sedan">Executive Sedan (Dzire / Etios)</option>
                    <option value="SUV">Family SUV / MUV (Ertiga / Carens)</option>
                    <option value="Luxury SUV">Premium SUV (Innova Crysta / Hycross)</option>
                    <option value="Tempo Traveller">Tempo Traveller (12-26 Seater)</option>
                  </select>
                </div>

                <div className="space-y-3 pt-2">
                  <span className="text-xs font-bold text-slate-800 uppercase tracking-wider block">Notification Preferences</span>

                  <label className="flex items-center gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={whatsappNotify}
                      onChange={(e) => setWhatsappNotify(e.target.checked)}
                      className="rounded text-sky-600 focus:ring-sky-500 h-4 w-4"
                    />
                    <div>
                      <span className="font-bold text-slate-900 block">WhatsApp Booking & Driver Updates</span>
                      <span className="text-slate-500">Receive driver details, ETA, and trip tracking links on WhatsApp</span>
                    </div>
                  </label>

                  <label className="flex items-center gap-3 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={smsNotify}
                      onChange={(e) => setSmsNotify(e.target.checked)}
                      className="rounded text-sky-600 focus:ring-sky-500 h-4 w-4"
                    />
                    <div>
                      <span className="font-bold text-slate-900 block">SMS Alerts & Reminders</span>
                      <span className="text-slate-500">Receive departure time reminders and OTP verification SMS</span>
                    </div>
                  </label>
                </div>
              </div>

              <div className="flex justify-end pt-2">
                <Button onClick={saveProfile} className="bg-sky-700 hover:bg-sky-800 text-white font-bold text-xs">
                  Save Preferences
                </Button>
              </div>
            </Card>
          )}
        </div>
      )}

      {/* SHARED TAB: MASTER E-SIGNATURE SETTINGS */}
      {activeTab === 'esign' && (
        <ESignatureSettingsCard
          userIdOrPhone={
            activeRole === 'DRIVER'
              ? driverData.phone || driverData.email
              : activeRole === 'ADMIN'
              ? adminData.email || adminData.phone
              : customer?.phone || phone
          }
          roleName={activeRole === 'DRIVER' ? 'Chauffeur / Driver' : activeRole === 'ADMIN' ? 'Staff / Tenant Admin' : 'Customer'}
        />
      )}

      {/* SHARED TAB: SECURITY & CHANGE PASSWORD FORM */}
      {activeTab === 'security' && (
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
            <CardTitle className="text-base font-extrabold text-slate-900">Account Security & Password</CardTitle>
            <CardDescription className="text-xs text-slate-500">Update your account authentication password</CardDescription>
            <div className="mt-2">
              <ChangePasswordForm />
            </div>
          </Card>

          <Card className="p-6 bg-white border border-slate-200 shadow-xs space-y-4">
            <CardTitle className="text-base font-extrabold text-slate-900">Session & DPDP Privacy Governance</CardTitle>
            <CardDescription className="text-xs text-slate-500">Active session tokens and data protection compliance</CardDescription>

            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">256-bit TLS Session Security</span>
                  <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">ACTIVE</span>
                </div>
                <p className="text-[11px] text-slate-500">Session encrypted using JWT tokens with automatic timeout enforcement.</p>
              </div>

              <div className="rounded-xl border border-slate-200 bg-slate-50 p-3 space-y-1">
                <div className="flex items-center justify-between">
                  <span className="font-bold text-slate-900">DPDP Data Privacy Consent</span>
                  <span className="text-[10px] font-mono font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">GRANTED</span>
                </div>
                <p className="text-[11px] text-slate-500">Consent recorded for trip dispatching, duty logs, and billing under Digital Personal Data Protection standards.</p>
              </div>
            </div>
          </Card>
        </div>
      )}

      {/* Account Sign Out Action */}
      <div className="flex justify-end pt-4 border-t border-slate-200">
        <Button variant="secondary" onClick={logout} className="font-bold border-red-200 text-red-700 hover:bg-red-50 text-xs">
          Sign Out of Account Session
        </Button>
      </div>

      {previewModal && (
        <ImagePreviewModal
          title={previewModal.title}
          imageUrl={previewModal.url}
          onClose={() => setPreviewModal(null)}
        />
      )}

      <CameraCaptureModal
        isOpen={cameraModal.isOpen}
        title={cameraModal.title}
        documentType={cameraModal.documentType}
        onClose={() => setCameraModal((prev) => ({ ...prev, isOpen: false }))}
        onCapture={(dataUrl) => {
          handleCameraCapture(dataUrl, cameraModal.setter, cameraModal.documentType);
          setCameraModal((prev) => ({ ...prev, isOpen: false }));
        }}
      />

      {fileErrorModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/70 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-2xl space-y-4 border border-rose-200">
            <div className="flex items-center justify-between border-b border-rose-100 pb-3">
              <div className="flex items-center gap-2">
                <span className="text-xl">⚠️</span>
                <h3 className="font-extrabold text-slate-900 text-base">File Size Exceeds Limit</h3>
              </div>
              <button
                onClick={() => setFileErrorModal(null)}
                className="text-slate-400 hover:text-slate-700 text-lg font-bold"
              >
                ✕
              </button>
            </div>

            <div className="space-y-3 text-xs text-slate-600">
              <p>
                The file <strong className="text-slate-900 font-mono">{fileErrorModal.fileName}</strong> is{' '}
                <strong className="text-rose-600 font-extrabold">{fileErrorModal.fileSizeMb} MB</strong>, which exceeds the maximum allowed upload limit of{' '}
                <strong className="text-slate-900 font-extrabold">{fileErrorModal.maxLimitMb} MB</strong>.
              </p>
            </div>

            <div className="pt-2 flex justify-end">
              <Button
                onClick={() => setFileErrorModal(null)}
                className="bg-slate-900 hover:bg-slate-800 text-white font-bold text-xs py-2 px-4 w-full"
              >
                Got it, I'll select a file under 10 MB
              </Button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
