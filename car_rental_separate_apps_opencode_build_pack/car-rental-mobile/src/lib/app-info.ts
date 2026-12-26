import { useQuery } from '@tanstack/react-query';
import { api } from '../api/client';

export type InfoTabKey = 'faq' | 'terms' | 'privacy' | 'about';

export interface AppInfoSection {
  id: string;
  title: string;
  body: string;
}

export interface AppInfoFaqItem {
  id: string;
  category: 'rides' | 'payments' | 'pass' | 'safety' | 'account';
  question: string;
  answer: string;
}

export interface AppInfoDocument {
  version: string;
  effectiveDate: string;
  readMinutes: number;
  summary: string[];
  sections: AppInfoSection[];
}

export interface PublicAppInfo {
  syncedAt: string;
  version: string;
  support: {
    phone: string;
    phoneDisplay: string;
    email: string;
    emergencyNumber: string;
    hours: string;
    slaNote: string;
  };
  terms: AppInfoDocument;
  privacy: AppInfoDocument;
  faq: {
    updatedAt: string;
    categories: { id: 'all' | AppInfoFaqItem['category']; label: string }[];
    items: AppInfoFaqItem[];
  };
  about: {
    brandName: string;
    tagline: string;
    description: string;
    companyLegalName: string;
    headquarters: string;
    website: string;
    highlights: { label: string; value: string }[];
  };
}

export const FALLBACK_APP_INFO: PublicAppInfo = {
  syncedAt: '2026-12-01T00:00:00.000Z',
  version: '2026.12',
  support: {
    phone: '18001234567',
    phoneDisplay: '1800 123 4567',
    email: 'support@wheelhouse.in',
    emergencyNumber: '112',
    hours: '24x7 live support',
    slaNote:
      'SLA timers pause while support waits on your reply. Sending a message resumes the timer.',
  },
  terms: {
    version: '2026.12',
    effectiveDate: '2026-12-01',
    readMinutes: 4,
    summary: [
      'Fares are locked before you confirm each ride and shown upfront with GST breakdown.',
      'Free cancellation applies inside the grace window; late cancels may incur a small fee.',
      'Never share OTPs or PINs outside the live pickup screen with your assigned captain.',
    ],
    sections: [
      {
        id: 't-account',
        title: '1. Account & Eligibility',
        body: 'You must provide a valid mobile number and accurate profile details to book rides or send parcels. Keep your login OTP and ride start PIN confidential.',
      },
      {
        id: 't-bookings',
        title: '2. Bookings, Locked Fares & Stops',
        body: 'Every ride quote shows a locked fare valid for the quoted window before pickup changes. Extra stops or destination changes after pickup may recalculate the final fare.',
      },
      {
        id: 't-payments',
        title: '3. Payments, Pass & Refunds',
        body: 'Pay via supported online methods or cash where enabled. Eligible refunds return to the original payment method within 3-5 business days.',
      },
      {
        id: 't-cancellations',
        title: '4. Cancellations & No-Shows',
        body: 'Free cancellation applies during the initial grace window. Repeated cancellations after a pilot arrives may incur a cancellation fee shown in your receipt.',
      },
      {
        id: 't-safety',
        title: '5. Rider Conduct & Safety',
        body: 'Treat pilots, vehicles, and parcel recipients with respect. Illegal goods or unsafe conduct lead to suspension. Call 112 in any emergency.',
      },
    ],
  },
  privacy: {
    version: '2026.12',
    effectiveDate: '2026-12-01',
    readMinutes: 3,
    summary: [
      'Location is used only for pickup accuracy, live trip tracking, and safety SOS.',
      'We never sell your personal phone number, ride history, or payment credentials.',
      'You can withdraw optional consent or request account deletion at any time.',
    ],
    sections: [
      {
        id: 'p-data',
        title: '1. Data We Collect',
        body: 'We collect account details, trip metadata, push tokens for ride alerts, and support attachments you choose to upload.',
      },
      {
        id: 'p-location',
        title: '2. Location & Live Tracking',
        body: 'Coordinates are shared with your assigned pilot only during an active booking and used for ETA, routing, and emergency support.',
      },
      {
        id: 'p-rights',
        title: '3. Retention, Consent & Deletion',
        body: 'Ride receipts and tax records are retained as required by law. You can withdraw marketing consent or request account deletion via Privacy & Safety settings or Support.',
      },
    ],
  },
  faq: {
    updatedAt: '2026-12-01',
    categories: [
      { id: 'all', label: 'All' },
      { id: 'rides', label: 'Rides' },
      { id: 'payments', label: 'Payments' },
      { id: 'pass', label: 'Pass' },
      { id: 'safety', label: 'Safety' },
      { id: 'account', label: 'Account' },
    ],
    items: [
      {
        id: 'faq-1',
        category: 'rides',
        question: 'How does Fare Lock work?',
        answer:
          'Your quoted price stays locked for the displayed window so sudden demand spikes do not change your fare before booking.',
      },
      {
        id: 'faq-2',
        category: 'payments',
        question: 'Where can I download GST receipts?',
        answer: 'Open Profile → My Rides, tap any completed trip, and view or share the GST receipt breakdown.',
      },
      {
        id: 'faq-3',
        category: 'pass',
        question: 'What benefits are included in Kwiqdo Pass?',
        answer:
          '₹0 platform fee on every ride while your Pass is active plus a 10% instant ride discount applied automatically at checkout (up to ₹50/ride, ₹349/month cap).',
      },
      {
        id: 'faq-4',
        category: 'safety',
        question: 'How do I trigger emergency help during a ride?',
        answer: 'Tap SOS on the active ride screen or call 112 directly from Help & Support.',
      },
    ],
  },
  about: {
    brandName: 'Kwiqdo',
    tagline: 'Fast, fair, upfront mobility for every ride.',
    description:
      'Kwiqdo brings bikes, autos, cabs, parcel delivery, rentals, and scheduled multi-stop rides into one clean experience with locked fares and 24x7 support.',
    companyLegalName: 'Kwiqdo Mobility Pvt. Ltd.',
    headquarters: 'Bengaluru, India',
    website: 'https://wheelhouse.in',
    highlights: [
      { label: 'Support', value: '24x7 Live' },
      { label: 'Pricing', value: 'Fare Locked' },
      { label: 'Receipts', value: 'GST Ready' },
    ],
  },
};

export function normalizeInfoTab(raw?: string): InfoTabKey {
  const value = String(raw ?? '').trim().toLowerCase();
  if (value === 'terms' || value === 'privacy' || value === 'about') return value;
  return 'faq';
}

export function useAppInfoQuery() {
  return useQuery({
    queryKey: ['public-app-info'],
    staleTime: 5 * 60_000,
    gcTime: 30 * 60_000,
    retry: 1,
    queryFn: async (): Promise<{ info: PublicAppInfo; isLiveSynced: boolean }> => {
      try {
        const companyId = process.env.EXPO_PUBLIC_COMPANY_ID || '';
        const query = companyId ? `?companyId=${encodeURIComponent(companyId)}` : '';
        const data = await api<PublicAppInfo>(`/public/content/app-info${query}`);
        if (data && data.terms && data.privacy && data.faq && data.about) {
          return { info: data, isLiveSynced: true };
        }
        return { info: FALLBACK_APP_INFO, isLiveSynced: false };
      } catch {
        return { info: FALLBACK_APP_INFO, isLiveSynced: false };
      }
    },
  });
}
