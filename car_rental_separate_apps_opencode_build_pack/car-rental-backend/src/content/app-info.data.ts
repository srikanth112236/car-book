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

export interface PublicAppInfoResponse {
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

export const DEFAULT_APP_INFO_VERSION = '2026.12';

export function buildPublicAppInfo(companyId: string): PublicAppInfoResponse {
  return {
    syncedAt: new Date().toISOString(),
    version: DEFAULT_APP_INFO_VERSION,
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
      version: DEFAULT_APP_INFO_VERSION,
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
          body: 'You must provide a valid mobile number and accurate profile details to book rides or send parcels. Keep your login OTP and ride start PIN confidential. You are responsible for activity under your account.',
        },
        {
          id: 't-bookings',
          title: '2. Bookings, Locked Fares & Stops',
          body: 'Every ride quote shows a locked fare valid for the quoted window before pickup changes. Adding extra stops, waiting beyond grace minutes, or changing the destination after pickup may recalculate the final fare.',
        },
        {
          id: 't-payments',
          title: '3. Payments, Pass & Refunds',
          body: 'You may pay via supported online methods or cash where enabled. Kwiqdo Pass discounts and zero-fee benefits apply only within your active monthly ride cap. Eligible refunds return to the original payment method within 3-5 business days.',
        },
        {
          id: 't-cancellations',
          title: '4. Cancellations & No-Shows',
          body: 'You may cancel without charge during the initial grace period after booking. Repeated cancellations after a pilot arrives at pickup may incur a cancellation fee shown in your receipt.',
        },
        {
          id: 't-safety',
          title: '5. Rider Conduct & Safety',
          body: 'Treat pilots, vehicles, and parcel recipients with respect. Illegal goods, harassment, or unsafe conduct lead to immediate trip termination and account suspension. Call 112 in any emergency.',
        },
        {
          id: 't-liability',
          title: '6. Service Availability & Liability',
          body: `Kwiqdo (${companyId}) connects riders with independent pilots and partner fleets. While we verify partners and monitor safety signals, service availability depends on traffic, weather, and nearby fleet supply.`,
        },
      ],
    },
    privacy: {
      version: DEFAULT_APP_INFO_VERSION,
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
          body: 'We collect account details (name, phone, email), trip metadata (pickup/drop coordinates, timestamps, fare receipts), device push tokens for ride alerts, and support attachments you choose to upload.',
        },
        {
          id: 'p-location',
          title: '2. Location & Live Tracking',
          body: 'Pickup search and live ride screens require location permission while using the app. Coordinates are shared with your assigned pilot only during an active booking and used for ETA, routing, and emergency support.',
        },
        {
          id: 'p-usage',
          title: '3. How We Use Information',
          body: 'Your information powers booking dispatch, fare locking, GST invoices, fraud prevention, customer support SLA tracking, and service reliability improvements.',
        },
        {
          id: 'p-sharing',
          title: '4. Limited Sharing',
          body: 'We share only necessary trip details with assigned pilots, payment gateways, SMS/notification providers, and emergency authorities when legally required or triggered via SOS.',
        },
        {
          id: 'p-rights',
          title: '5. Retention, Consent & Deletion',
          body: 'Ride receipts and tax records are retained as required by Indian law. You can withdraw marketing consent or submit a deletion request through Privacy & Safety settings or by contacting support.',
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
            'When you view a quote in Choose a Ride, your price is locked for the displayed timer window so sudden demand spikes do not change your fare before booking.',
        },
        {
          id: 'faq-2',
          category: 'rides',
          question: 'Can I schedule a ride or add multiple stops?',
          answer:
            'Yes. Open Scheduled & Multi-Stop from Home, Services, or Profile to book up to 7 days ahead and add intermediate stops before confirming.',
        },
        {
          id: 'faq-3',
          category: 'rides',
          question: 'What if my pilot asks to cancel?',
          answer:
            'Cancel using the reason "Pilot asked to cancel" and raise a quick ticket if a fee appears. Our support team reviews and waives invalid fees.',
        },
        {
          id: 'faq-4',
          category: 'payments',
          question: 'Where can I download GST receipts?',
          answer:
            'Open Profile → My Rides, tap any completed trip, and view or share the full GST receipt breakdown directly.',
        },
        {
          id: 'faq-5',
          category: 'payments',
          question: 'How long do online refunds take?',
          answer:
            'Approved refunds are initiated immediately by Kwiqdo and typically reflect in your UPI or card account within 3-5 business days.',
        },
        {
          id: 'faq-6',
          category: 'pass',
          question: 'What benefits are included in Kwiqdo Pass?',
          answer:
            'Kwiqdo Pass gives zero platform fee on up to 40 rides per month plus an instant percentage discount applied automatically at checkout.',
        },
        {
          id: 'faq-7',
          category: 'pass',
          question: 'Can I pause or cancel Pass autopay?',
          answer:
            'Yes. Go to Profile → Kwiqdo Pass → Autopay tab to manage renewal settings before your next billing date.',
        },
        {
          id: 'faq-8',
          category: 'safety',
          question: 'How do I trigger emergency help during a ride?',
          answer:
            'Tap the SOS button on the active ride screen or call 112 directly from Help & Support. Share your live trip link with trusted contacts anytime.',
        },
        {
          id: 'faq-9',
          category: 'safety',
          question: 'I left an item in the vehicle. What should I do?',
          answer:
            'Open Help & Support → New Ticket, select Ride issue, include the Ride ID if available, and describe the item. We contact the pilot right away.',
        },
        {
          id: 'faq-10',
          category: 'account',
          question: 'How do I delete my account or withdraw consent?',
          answer:
            'Open Privacy tab inside Legal & Info or raise an Account / KYC ticket in Help & Support. Requests are processed under our retention policy.',
        },
      ],
    },
    about: {
      brandName: 'Kwiqdo',
      tagline: 'Fast, fair, upfront mobility for every ride.',
      description:
        'Kwiqdo brings bikes, autos, cabs, parcel delivery, rentals, and scheduled multi-stop rides into one clean experience with locked fares, verified pilots, and 24x7 support.',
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
}
