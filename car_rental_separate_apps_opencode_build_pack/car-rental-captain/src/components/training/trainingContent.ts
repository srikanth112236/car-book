export type TrainingTab = 'guides' | 'faq' | 'terms' | 'privacy';

export type GuideModule = {
  id: string;
  title: string;
  duration: string;
  category: string;
  summary: string;
  steps: string[];
};

export type FaqCategory = 'All' | 'Earnings' | 'Payouts' | 'Trips' | 'Safety' | 'KYC';

export type FaqItem = {
  id: string;
  category: Exclude<FaqCategory, 'All'>;
  q: string;
  a: string;
};

export type LegalSection = {
  id: string;
  num: string;
  title: string;
  body: string;
  bullets?: string[];
};

export const GUIDE_MODULES: GuideModule[] = [
  {
    id: 'otp-safety',
    title: 'Safety & OTP Handover',
    duration: '2 min',
    category: 'Safety',
    summary: 'Verify every pickup and drop using the in-app OTP before starting or closing a trip.',
    steps: [
      'Confirm rider name and pickup pin before unlocking doors.',
      'Ask for the 4–6 digit OTP in person. Never ask for OTP over phone or chat.',
      'Use the in-app SOS button immediately during any emergency.',
    ],
  },
  {
    id: 'payments-qr',
    title: 'Payments & Company Dynamic QR',
    duration: '2 min',
    category: 'Payments',
    summary: 'Collect only the server-locked fare through approved cash or dynamic QR channels.',
    steps: [
      'Never show personal UPI QR codes or ask riders to pay off-platform.',
      'For QR trips, wait for the green verified-paid chime before ending handover.',
      'Log exact cash collected on cash rides so dues stay accurate.',
    ],
  },
  {
    id: 'slabs-online',
    title: 'Marginal Slabs & 40% Online Share',
    duration: '3 min',
    category: 'Earnings',
    summary: 'Lower your daily commission rate automatically as you complete more IST-day trips.',
    steps: [
      'Your commission slab resets every night at midnight IST (e.g. 15% → 12% → 10%). Trip thresholds depend on your vehicle category (Bike, Auto or Cab).',
      'Higher daily trip counts unlock lower fee rates on subsequent trips.',
      'Keep your rolling online/QR trip share ≥40% to avoid ONLINE_ONLY dispatch restrictions.',
    ],
  },
  {
    id: 'parcel-dual',
    title: 'Parcel & Dual-Mode SOP',
    duration: '2 min',
    category: 'Operations',
    summary: 'Handle rides, parcels, or both smoothly while protecting proof-of-delivery.',
    steps: [
      'Switch between Rides, Parcel, or Both from the Home Shift Command Deck.',
      'Capture clear pickup and delivery photos before verifying parcel OTP.',
      'For COD parcels, confirm exact cash amount before completing drop-off.',
    ],
  },
  {
    id: 'docs-hygiene',
    title: 'Vehicle & Document Hygiene',
    duration: '1 min',
    category: 'Compliance',
    summary: 'Keep DL, RC, Insurance, and PUC updated to stay eligible for uninterrupted dispatch.',
    steps: [
      'Upload clear, glare-free photos of all required documents in Documents Vault.',
      'Renew expiring insurance or PUC at least 7 days before expiry.',
      'Switch active vehicle class in Vehicles & Switcher before going online.',
    ],
  },
  {
    id: 'ratings-fairplay',
    title: 'Ratings & Anti-Gaming Policy',
    duration: '2 min',
    category: 'Standards',
    summary: 'Protect bonus eligibility and high-priority dispatch through honest trip completion.',
    steps: [
      'Keep acceptance strong and avoid cancelling after accepting without valid reason.',
      'Do not create duplicate accounts, spoof GPS, or run fake short trips.',
      'Violations can pause milestone rewards and Free-day credits automatically.',
    ],
  },
];

export const FAQ_CATEGORIES: FaqCategory[] = ['All', 'Earnings', 'Payouts', 'Trips', 'Safety', 'KYC'];

export const FAQ_ITEMS: FaqItem[] = [
  {
    id: 'f1',
    category: 'Earnings',
    q: 'How do daily commission slabs work?',
    a: 'Commission slabs run on IST calendar days. As you complete more trips within a day, your fee percentage steps down automatically (for example 15% → 12% → 10%). Thresholds are set per vehicle category (Bike, Auto, Cab). Your current slab rate and progress toward the next tier are shown live on Home and Earnings.',
  },
  {
    id: 'f2',
    category: 'Earnings',
    q: 'What is a Free-day Credit and how do I use it?',
    a: 'One Free-day Credit gives you 0% commission for an entire IST day. Earn credits from reachable weekly and monthly milestones (volume, consistency and quality) for your vehicle category. Activate a credit from Free-day Wallet — even trips completed earlier that same IST day have their commission refunded automatically.',
  },
  {
    id: 'f3',
    category: 'Earnings',
    q: 'Do Free-day Credits expire?',
    a: 'Yes. Each credit is valid for 90 days from the date it is granted (unless your city program overrides the period). Unused credits expire automatically, and only one credit can be activated per IST day.',
  },
  {
    id: 'f4',
    category: 'Earnings',
    q: 'What are Partner Plans (0% fee passes)?',
    a: 'Partner Plans are optional daily, weekly, or monthly subscription passes. When active, eligible trips carry reduced or 0% platform commission depending on the pass perks shown before purchase.',
  },
  {
    id: 'f5',
    category: 'Payouts',
    q: 'When do I receive my bank or UPI payouts?',
    a: 'Completed online/QR earnings settle into your verified bank or UPI account according to your Payout Hub schedule (daily auto-payout or manual withdrawal where available). You can track every credit, debit, and refund inside Earnings → Ledger.',
  },
  {
    id: 'f6',
    category: 'Payouts',
    q: 'Why is my account set to ONLINE_ONLY?',
    a: 'If your cash dues cross the platform hard cap or your rolling online/QR trip share drops below 40%, cash trips are temporarily paused until dues are cleared or your online share recovers. You can continue accepting online/QR trips normally.',
  },
  {
    id: 'f7',
    category: 'Payouts',
    q: 'How does Earnings Advance work?',
    a: 'Eligible pilots with consistent trip history can request a short-term Earnings Advance directly from the Earnings Advance screen. Repayment terms, fee disclosure, and installment progress are shown clearly before you accept any offer.',
  },
  {
    id: 'f8',
    category: 'Trips',
    q: 'What should I do if a rider refuses to pay or shows a fake screenshot?',
    a: 'Do not accept static screenshots. Only release a QR trip after the Kwiqdo app plays the verified-paid chime and updates the trip status. For unresolved payment disputes, end the trip safely and raise a ticket immediately under Safety & Support.',
  },
  {
    id: 'f9',
    category: 'Trips',
    q: 'How do I avoid accidental Go Offline taps?',
    a: 'Going Online is a single tap so you can start earning quickly. Going Offline uses Slide-to-Confirm on the Home Shift Command Deck to prevent accidental taps while your phone is mounted.',
  },
  {
    id: 'f10',
    category: 'Safety',
    q: 'How do I trigger emergency SOS during a ride?',
    a: 'Open Safety & Support or tap the SOS shield on an active trip screen. Keep GPS enabled and battery optimization disabled (check Device & Alert Health) so emergency coordinates and dispatch alerts reach our 24×7 team without delay.',
  },
  {
    id: 'f11',
    category: 'KYC',
    q: 'How long does KYC & document verification take?',
    a: 'DigiLocker-assisted DL/RC checks and UPI penny-drop verification typically complete within minutes. Manual document uploads go through compliance review and usually clear within 24–48 business hours. Your raw ID numbers are always masked in the app.',
  },
  {
    id: 'f12',
    category: 'KYC',
    q: 'Can I switch between multiple vehicles?',
    a: 'Yes. Add approved vehicles in Vehicles & Switcher. Select the vehicle you are driving today before going online so riders see the accurate vehicle number and class.',
  },
];

export const TERMS_SECTIONS: LegalSection[] = [
  {
    id: 't1',
    num: '01',
    title: 'Independent Partner Relationship',
    body: 'By registering on the Kwiqdo Pilot app, you operate as an independent service partner, not an employee, agent, or franchisee of Kwiqdo. You choose when to go online, which vehicle class to operate, and which offers to accept.',
  },
  {
    id: 't2',
    num: '02',
    title: 'Eligibility, KYC & Vehicle Compliance',
    body: 'You must hold a valid Indian Driving Licence, Vehicle Registration Certificate (RC), active motor insurance, and valid PUC/permit required for commercial or parcel operations in your city.',
    bullets: [
      'Provide truthful identity and payout details verified via DigiLocker or manual review.',
      'Maintain roadworthy vehicles matching the active vehicle selected in the app.',
      'Never share your Pilot account, OTPs, or login credentials with another person.',
    ],
  },
  {
    id: 't3',
    num: '03',
    title: 'Fares, Commission Slabs & Passes',
    body: 'Trip fares, cancellation fees, waiting charges, and daily marginal commission slabs are calculated strictly on the server based on trip distance, duration, surge zone, and active IST-day slab or Partner Plan pass.',
    bullets: [
      'Commission rates and Partner Plan prices may be updated with prior in-app notice.',
      'Free-day credits and promotional bonuses follow server-enforced anti-gaming eligibility.',
    ],
  },
  {
    id: 't4',
    num: '04',
    title: 'Cash Collection, Dynamic QR & Settlement',
    body: 'Pilots must collect only the exact server-locked fare displayed at trip completion. Using personal UPI QR codes or collecting off-platform charges is strictly prohibited.',
    bullets: [
      'Company dues accrued from cash trips must be settled before reaching the hard cap.',
      'Verified online/QR payouts are remitted to the verified bank/UPI account on file.',
    ],
  },
  {
    id: 't5',
    num: '05',
    title: 'Safety, Conduct & Zero Tolerance',
    body: 'Kwiqdo enforces a zero-tolerance policy for unsafe driving, intoxication, harassment, discrimination, intimidation, or refusal to follow lawful traffic regulations.',
  },
  {
    id: 't6',
    num: '06',
    title: 'Fraud, GPS Spoofing & Cancellations',
    body: 'Mock locations, fake trips, collusion for milestone rewards, excessive post-accept cancellations, or tampering with proof-of-delivery photos may result in reward forfeiture and account suspension.',
  },
  {
    id: 't7',
    num: '07',
    title: 'Suspension, Termination & Appeals',
    body: 'We may temporarily pause or permanently deactivate access for material policy breaches, expired compliance documents, or unresolved safety complaints. You may submit an appeal through Safety & Support.',
  },
  {
    id: 't8',
    num: '08',
    title: 'Governing Law & Updates',
    body: 'These Terms are governed by the laws of India. Continued use of the Pilot app after updated terms are posted constitutes acceptance of the revised Terms.',
  },
];

export const PRIVACY_SECTIONS: LegalSection[] = [
  {
    id: 'p1',
    num: '01',
    title: 'Data We Collect',
    body: 'To operate dispatch, payouts, and safety features, Kwiqdo collects only necessary operational data:',
    bullets: [
      'Identity & KYC: Name, phone number, masked DL/RC status, document expiry dates, and verified bank/UPI metadata.',
      'Trip & Finance: Ride/parcel history, OTP verification timestamps, earnings ledger, slabs, and invoice records.',
      'Device & Push: App version, FCM push token, battery/GPS health signals, and crash diagnostics.',
    ],
  },
  {
    id: 'p2',
    num: '02',
    title: 'Location & Background Tracking',
    body: 'When you are Online or on an active trip, the app collects precise GPS location (including in the background) to match nearby offers, calculate accurate fares, display live demand heatmaps, and support emergency SOS.',
    bullets: [
      'Location tracking pauses for dispatch once you slide Go Offline.',
      'You can revoke OS location permissions anytime via Device Settings.',
    ],
  },
  {
    id: 'p3',
    num: '03',
    title: 'How We Use Your Data',
    body: 'Your information is processed to verify eligibility, route offers, compute fares and commission slabs, disburse payouts, prevent fraud, provide 24×7 support, and meet legal/tax compliance obligations.',
  },
  {
    id: 'p4',
    num: '04',
    title: 'Sharing & Data Retention',
    body: 'We never sell your personal data. Limited details (first name, vehicle number, live trip location) are shared with assigned riders strictly during active trips. Financial and compliance records are retained only as long as required under Indian law.',
  },
  {
    id: 'p5',
    num: '05',
    title: 'Security & Masking',
    body: 'All API traffic is encrypted in transit (HTTPS/TLS). Sensitive KYC identifiers (DL, RC, bank/UPI details) are masked on mobile screens so full numbers are never exposed unnecessarily.',
  },
  {
    id: 'p6',
    num: '06',
    title: 'Your Privacy Rights (DPDP Act)',
    body: 'Under applicable Indian data protection law, you may request access, correction, consent withdrawal, or account data deletion directly from Privacy & Data Controls.',
  },
  {
    id: 'p7',
    num: '07',
    title: 'Grievance Officer & Contact',
    body: 'For privacy concerns, data requests, or complaints, raise a ticket via Safety & Support inside the app or contact the Kwiqdo Privacy Grievance Desk. Requests are acknowledged within 72 hours.',
  },
];

export const LEGAL_EFFECTIVE_DATE = 'Updated Dec 2026';
