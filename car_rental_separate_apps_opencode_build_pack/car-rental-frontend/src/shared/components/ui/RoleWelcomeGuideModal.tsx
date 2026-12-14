import React, { useState, useMemo } from 'react';
import { useAuthStore } from '@/app/store';
import { Button } from '@/shared/components/ui/Button';
import { Icon } from '@/shared/components/ui/Icon';

export interface RoleWelcomeGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
  roleOverride?: string;
}

interface GuideSlide {
  icon: string;
  badge: string;
  badgeColor: string;
  title: string;
  description: string;
  points: { title: string; desc: string }[];
  proTip: string;
}

export const RoleWelcomeGuideModal: React.FC<RoleWelcomeGuideModalProps> = ({
  isOpen,
  onClose,
  roleOverride,
}) => {
  const user = useAuthStore((s) => s.user);
  const permissions = useAuthStore((s) => s.permissions);
  const [step, setStep] = useState(1);

  const activeRole = (roleOverride || user?.role || 'STAFF').toUpperCase();

  // Dynamic slide content generation based on active role and specific staff permissions
  const slides: GuideSlide[] = useMemo(() => {
    // 1. DRIVER GUIDE
    if (activeRole === 'DRIVER' || user?.isDriver) {
      return [
        {
          icon: '🚗',
          badge: 'Duty Status & Shift Management',
          badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          title: 'Welcome to Driver Duty Console',
          description: 'Control your live availability, view assigned branches, and receive real-time passenger pickup dispatches.',
          points: [
            { title: 'Duty Switch', desc: 'Toggle On-Duty to become eligible for instant rental assignments and customer dispatches.' },
            { title: 'Branch Alignment', desc: 'Your active branch determines your vehicle pool and primary pickup routes.' },
            { title: 'Realtime Alerts', desc: 'Receive instant audio and visual notifications when a booking is assigned to your queue.' },
          ],
          proTip: 'Always turn on your Duty Status at the start of your shift to accept trips without delay.',
        },
        {
          icon: '🛣️',
          badge: 'Trip Completion & Ride Logging',
          badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
          title: 'Complete Rides & Log Trip Details',
          description: 'Mark trips completed, log fuel and toll expenses, and keep your ride history accurate for settlement.',
          points: [
            { title: 'Trip Status Updates', desc: 'Progress each trip through Arrived, Started, In Progress, and Completed from the duty console.' },
            { title: 'Expense Logging', desc: 'Record tolls, parking, and fuel slips immediately so they reconcile into your batta ledger.' },
            { title: 'Ride History', desc: 'Your completed trips build a verified history used for weekly payout settlement.' },
          ],
          proTip: 'Log expenses right after each drop-off so nothing is missed before the next dispatch arrives.',
        },
        {
          icon: '🗺️',
          badge: 'Turn-by-Turn Navigation',
          badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
          title: 'Live Navigation & Trip Routing',
          description: 'Get turn-by-turn Google Maps routing directly to the customer pickup location and drop-off hubs.',
          points: [
            { title: 'One-Tap Navigation', desc: 'Tap "Navigate to Customer" to launch optimized routes avoiding heavy traffic zones.' },
            { title: 'Passenger ETA Sharing', desc: 'Live GPS synchronization automatically updates the customer on your real-time arrival time.' },
            { title: 'Live Trip Telematics', desc: 'Keep trip status updated: En Route to Pickup, Customer Boarded, and Trip In Progress.' },
          ],
          proTip: 'Update status to "En Route" as soon as you depart so the customer receives SMS & WhatsApp arrival notifications.',
        },
        {
          icon: '🔑',
          badge: 'Passenger Handover & Code Pass',
          badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
          title: 'Customer Pickup & OTP Verification',
          description: 'Authenticate the customer safely using their dynamic 4-digit pickup passcode and digital signature.',
          points: [
            { title: 'Pickup Pass Code', desc: 'Verify the 4-digit code shown on the passenger’s mobile app before handing over keys.' },
            { title: 'Driving License Check', desc: 'For self-drive bookings, cross-check original physical license against the registered profile.' },
            { title: 'E-Sign Handover', desc: 'Collect passenger e-signature directly on your smartphone screen to lock handover.' },
          ],
          proTip: 'Never release keys without validating the customer’s pickup passcode.',
        },
        {
          icon: '💰',
          badge: 'Daily Batta & Expense Settlement',
          badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
          title: 'Batta, Tolls & Earnings Ledger',
          description: 'Track your daily driver allowance, log reimbursed fuel expenses, and verify weekly salary settlements.',
          points: [
            { title: 'Daily Batta Tracking', desc: 'Automated credit of driver batta allowances based on outstation vs city duty hours.' },
            { title: 'Toll & Fastag Log', desc: 'Fastag highway deductions are automatically reconciled with client invoices.' },
            { title: 'Weekly Payout Roster', desc: 'Review completed trip payouts, approved overtime, and bank disbursement receipts.' },
          ],
          proTip: 'Upload fuel slips immediately via the console camera button for same-day expense reimbursement.',
        },
      ];
    }

    // 2. SALES PARTNER GUIDE
    if (activeRole === 'SALES_PARTNER') {
      return [
        {
          icon: '🤝',
          badge: 'Partner Program Overview',
          badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
          title: 'Welcome to the Sales Partner Workspace',
          description: 'Grow your recurring revenue by onboarding car rental operators and vehicle fleet owners to our enterprise SaaS platform.',
          points: [
            { title: 'Direct Referral Link', desc: 'Share your personalized partner URL to register new rental businesses automatically under your code.' },
            { title: 'Promo Code Discount', desc: 'Offer new operators exclusive 10% signup discounts and 7-day extended trials using your promo code.' },
            { title: 'Enterprise Support', desc: 'Access dedicated sales engineer assistance to help close multi-branch rental operators.' },
          ],
          proTip: 'Your promo code is pre-baked into your shareable referral link for frictionless operator onboarding.',
        },
        {
          icon: '🏢',
          badge: 'Client Onboarding Desk',
          badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
          title: 'Register & Onboard New Operators',
          description: 'Quickly set up prospective car rental companies, assign initial locations, and activate their 7-day test sandbox.',
          points: [
            { title: 'Single & Multi-Branch Tiers', desc: 'Select appropriate plans: Starter single-hub, Pro multi-branch, or Enterprise custom fleet.' },
            { title: 'Instant Account Provisioning', desc: 'The client receives automated login credentials with immediate workspace access.' },
            { title: 'Trial Conversion Tracking', desc: 'Monitor customer trial usage, fleet count, and booking volume from your active roster.' },
          ],
          proTip: 'Operators who configure at least 5 fleet vehicles during their trial convert at over 85%.',
        },
        {
          icon: '📈',
          badge: '10% Recurring Commission',
          badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
          title: 'Commission Architecture & Growth',
          description: 'Earn a steady 10% monthly recurring commission on all subscription billings for the lifetime of referred accounts.',
          points: [
            { title: 'Perpetual Monthly Share', desc: 'Earn 10% every month as long as the operator maintains an active SaaS plan.' },
            { title: 'Addon & Fleet Expansion', desc: 'Commissions automatically scale when operators add more branches, vehicles, or AI add-ons.' },
            { title: 'Transparent Calculation', desc: 'Track exact gross billing, net commission, and recurring renewal dates in real time.' },
          ],
          proTip: 'Focus on multi-branch operators to maximize high-ticket recurring monthly payouts.',
        },
        {
          icon: '💳',
          badge: 'Payouts & Settlement Ledger',
          badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
          title: 'Commission Ledger & Bank Transfers',
          description: 'Review monthly earnings, download automated tax invoices, and receive direct NEFT/RTGS bank settlements.',
          points: [
            { title: 'Automated Payout Cycle', desc: 'Commission payouts are disbursed on the 1st of every month directly to your bank.' },
            { title: 'Detailed Statements', desc: 'Download PDF earnings statements with breakdown per operator and plan tier.' },
            { title: 'TDS & GST Compliant', desc: 'Tax deduction and GST invoicing are fully handled and itemized.' },
          ],
          proTip: 'Keep your registered bank account and PAN/GST updated in your Partner Profile to prevent payout hold-ups.',
        },
        {
          icon: '🚀',
          badge: 'Sales Collateral & Acceleration',
          badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
          title: 'Marketing Resources & Partner Support',
          description: 'Equip your sales efforts with official pitch decks, comparison sheets, and customer success templates.',
          points: [
            { title: 'Product Pitch Decks', desc: 'Download presentation slides highlighting GPS telematics, AI optimization, and GST billing.' },
            { title: 'Feature Comparison Guides', desc: 'Compare platform capabilities against legacy desktop rental software.' },
            { title: 'Priority Support Channel', desc: 'Reach our superadmin partner desk anytime for custom enterprise quote approvals.' },
          ],
          proTip: 'Use our sample ROI calculator when meeting prospective fleet owners to illustrate cost savings.',
        },
      ];
    }

    // 3. DISPATCHER / OPERATIONS STAFF GUIDE
    const isDispatcher = activeRole.includes('DISPATCH') || permissions.includes('dispatch.view') || permissions.includes('operations.view');
    if (isDispatcher) {
      return [
        {
          icon: '🎛️',
          badge: 'Live Dispatch Operations',
          badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
          title: 'Welcome to Central Dispatch Board',
          description: 'Oversee all upcoming departures, customer rental requests, and vehicle assignments from a single command screen.',
          points: [
            { title: 'Queue Triage', desc: 'Monitor confirmed bookings requiring vehicle or driver allocation in the next 24 hours.' },
            { title: 'Fast Allocation Engine', desc: 'Match ready vehicles with available chauffeurs based on location hub and vehicle category.' },
            { title: 'Real-Time Sync', desc: 'Any allocation immediately pushes to the driver duty app and customer trip tracking.' },
          ],
          proTip: 'Filter by "Unassigned" to quickly identify and dispatch urgent trips departing within the hour.',
        },
        {
          icon: '🚘',
          badge: 'Fleet Availability Radar',
          badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
          title: 'Vehicle Fleet Status & Readiness',
          description: 'Track which cars are clean, inspected, and ready on the lot versus cars currently out on rent or in maintenance.',
          points: [
            { title: 'Visual Status Badges', desc: 'Instantly view Available, On-Trip, Reserved, or In-Service status for each vehicle.' },
            { title: 'Hub Inventory Balancing', desc: 'Monitor fleet counts across primary hubs to avoid vehicle shortages during peak demand.' },
            { title: 'Quick Vehicle Detail', desc: 'View current fuel level, tyre health, and upcoming service milestones with one click.' },
          ],
          proTip: 'Vehicles marked "In-Inspection" automatically become available once the checklist is signed off.',
        },
        {
          icon: '👨‍✈️',
          badge: 'Chauffeur Rostering',
          badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
          title: 'Driver Duty & Shift Scheduling',
          description: 'Coordinate chauffeur rosters, monitor active on-duty drivers, and balance daily trip workload.',
          points: [
            { title: 'Live Driver Status', desc: 'See who is On-Duty, Off-Duty, or En-Route to a passenger pickup location.' },
            { title: 'Workload Balancing', desc: 'Distribute trips evenly among drivers to prevent driver fatigue and overtime overload.' },
            { title: 'Direct Dispatch Push', desc: 'Reassign or swap drivers instantly if an assigned chauffeur reports sick or delayed.' },
          ],
          proTip: 'Verify driver duty status before assigning long outstation trips to ensure zero delays.',
        },
        {
          icon: '📋',
          badge: 'Digital Handover & Returns',
          badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
          title: 'Vehicle Handover & Return Audits',
          description: 'Manage the physical vehicle release and check-in inspection without physical paperwork.',
          points: [
            { title: 'Digital Handover Pass', desc: 'Generate customer pickup passes with verified fuel and odometer readings.' },
            { title: 'Return Checklist', desc: 'Log return odometer, check for new scratches, and record extra hours or excess KM.' },
            { title: 'Damage Escrow Hold', desc: 'Instantly flag vehicle damage to security deposit before release of rental settlement.' },
          ],
          proTip: 'Return checklists automatically compute excess kilometer charges directly onto the customer invoice.',
        },
        {
          icon: '🛠️',
          badge: 'Maintenance & Fast Alerting',
          badgeColor: 'bg-rose-50 text-rose-700 border-rose-200',
          title: 'Vehicle Maintenance & Compliance',
          description: 'Keep all rental vehicles compliant, roadworthy, and updated with statutory insurance and fitness certificates.',
          points: [
            { title: 'Scheduled Servicing', desc: 'Block vehicles from dispatch when periodic oil change or brake service is due.' },
            { title: 'Statutory Document Alerts', desc: 'Receive 15-day alerts for expiring Vehicle Fitness, PUC, and Insurance policies.' },
            { title: 'Incident Reporting', desc: 'Log minor breakdown or roadside assistance requests directly into the vehicle ledger.' },
          ],
          proTip: 'A vehicle in maintenance is automatically excluded from the quote and booking calendar.',
        },
      ];
    }

    // 4. CUSTOM / RESTRICTED STAFF (DYNAMIC BASED ON ASSIGNED CAPABILITIES)
    // Build dynamic slides according to what this staff member can access
    const dynamicSlides: GuideSlide[] = [];

    // Slide 1: Welcome Slide (Tailored to their role name)
    dynamicSlides.push({
      icon: '👋',
      badge: 'Assigned Role Workspace',
      badgeColor: 'bg-slate-100 text-slate-800 border-slate-200',
      title: `Welcome to Your ${user?.role || 'Staff'} Workspace`,
      description: 'Your user profile has been configured with custom permissions tailored specifically to your daily operational responsibilities.',
      points: [
        { title: 'Tailored Access', desc: 'You have direct access to your designated operational modules without unnecessary clutter.' },
        { title: 'Secure Environment', desc: 'All transactions, record edits, and updates are logged securely in company audit logs.' },
        { title: 'Multi-Branch Support', desc: 'Your workspace displays live data relevant to your assigned branch locations.' },
      ],
      proTip: 'You can review your active branch and account details at any time from the top navigation bar.',
    });

    // Check capability 1: Leads / CRM
    const canLeads = permissions.includes('*') || permissions.some((p) => p.startsWith('leads.'));
    if (canLeads) {
      dynamicSlides.push({
        icon: '🎯',
        badge: 'Lead & Inquiry Management',
        badgeColor: 'bg-blue-50 text-blue-700 border-blue-200',
        title: 'Leads Pipeline & Inquiry Desk',
        description: 'Capture inbound customer trip inquiries, follow up promptly, and convert prospective leads into active bookings.',
        points: [
          { title: 'Inquiry Capture', desc: 'Log calls, WhatsApp inquiries, and website leads into the centralized CRM pipeline.' },
          { title: 'Status Tracking', desc: 'Move leads smoothly from New to Contacted, Quoted, Negotiating, and Won/Lost.' },
          { title: 'Quick Follow-Up Reminders', desc: 'Set scheduled follow-up alerts to ensure no interested traveler is forgotten.' },
        ],
        proTip: 'Convert a won lead into a booking with one click — all customer details transfer automatically.',
      });
    }

    // Check capability 2: Customers
    const canCustomers = permissions.includes('*') || permissions.some((p) => p.startsWith('customers.'));
    if (canCustomers) {
      dynamicSlides.push({
        icon: '👥',
        badge: 'Customer Management & KYC',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        title: 'Customer Directory & Identity Verification',
        description: 'Manage traveler profiles, verify driving licenses and Aadhaar/Passport KYC documents, and monitor customer lifetime value.',
        points: [
          { title: 'Verified Customer Profiles', desc: 'Maintain complete contact records, driving license photos, and corporate billing GSTINs.' },
          { title: 'Document Verification', desc: 'Approve or reject customer identity proofs before vehicle pickup.' },
          { title: 'Booking History & Loyalty', desc: 'Review lifetime trip history, favorite car categories, and loyalty reward tiers.' },
        ],
        proTip: 'Verified customers enjoy instant booking approval without repeating document checks.',
      });
    }

    // Check capability 3: Bookings
    const canBookings = permissions.includes('*') || permissions.some((p) => p.startsWith('bookings.'));
    if (canBookings) {
      dynamicSlides.push({
        icon: '📅',
        badge: 'Bookings & Rental Desk',
        badgeColor: 'bg-amber-50 text-amber-700 border-amber-200',
        title: 'Reservations & Rental Contracts',
        description: 'Create new car rental reservations, generate competitive quotes, and oversee pickup schedules.',
        points: [
          { title: 'Fast Booking Creation', desc: 'Reserve cars by date range, branch hub, self-drive or chauffeur driven options.' },
          { title: 'Instant Quote Calculator', desc: 'Generate multi-tier quotes including base tariff, GST, driver batta, and fuel policy.' },
          { title: 'Automated Confirmations', desc: 'Customers automatically receive booking vouchers via WhatsApp and Email.' },
        ],
        proTip: 'Check the real-time availability calendar before confirming same-day vehicle reservations.',
      });
    }

    // Check capability 4: Fleet / Vehicles
    const canFleet = permissions.includes('*') || permissions.some((p) => p.startsWith('vehicles.'));
    if (canFleet) {
      dynamicSlides.push({
        icon: '🚘',
        badge: 'Fleet & Asset Management',
        badgeColor: 'bg-indigo-50 text-indigo-700 border-indigo-200',
        title: 'Fleet Catalog & Vehicle Health',
        description: 'Manage vehicle inventory, track registration details, and ensure all fleet units remain in peak condition.',
        points: [
          { title: 'Vehicle Roster', desc: 'Maintain vehicle makes, models, license plates, transmission types, and seat capacities.' },
          { title: 'Insurance & PUC Alerts', desc: 'Monitor renewal deadlines for vehicle insurance, fitness certificates, and permits.' },
          { title: 'Odometer Logs', desc: 'Track kilometers run per car to schedule timely preventative maintenance.' },
        ],
        proTip: 'Keep vehicle photo albums up to date to showcase clean cars on quotes and booking proposals.',
      });
    }

    // Check capability 5: Finance & Invoicing
    const canFinance = permissions.includes('*') || permissions.some((p) => p.startsWith('finance.') || p.startsWith('invoices.') || p.startsWith('payments.'));
    if (canFinance) {
      dynamicSlides.push({
        icon: '💳',
        badge: 'Finance & Invoicing Desk',
        badgeColor: 'bg-teal-50 text-teal-700 border-teal-200',
        title: 'Invoicing, Payments & Financial Records',
        description: 'Generate GST-compliant tax invoices, record incoming customer payments, and track outstanding ledger balances.',
        points: [
          { title: 'GST Tax Invoices', desc: 'Create computerized invoices with automated CGST/SGST/IGST tax calculation.' },
          { title: 'Payment Collection', desc: 'Record advance deposits, UPI payments, credit card receipts, and bank transfers.' },
          { title: 'Pending Dues Tracking', desc: 'Monitor aging balances and send one-click payment reminder alerts to customers.' },
        ],
        proTip: 'Collect advance deposits during booking creation to lock vehicles and reduce no-shows.',
      });
    }

    // Fallback/Safety: Fill remaining slots up to 5 slides if user has limited permissions
    if (dynamicSlides.length < 5) {
      dynamicSlides.push({
        icon: '⚡',
        badge: 'Operations & Communication',
        badgeColor: 'bg-purple-50 text-purple-700 border-purple-200',
        title: 'Fast Communication & Activity Log',
        description: 'Stay connected with teammates, receive real-time system alerts, and document vital operational notes.',
        points: [
          { title: 'Activity Timeline', desc: 'Every record features an unalterable activity log showing when changes were made.' },
          { title: 'Direct Notes & Flags', desc: 'Attach internal notes to bookings and customer files visible only to authorized staff.' },
          { title: 'Instant Notifications', desc: 'Bell icon in top bar alerts you immediately when your assigned tasks update.' },
        ],
        proTip: 'Add detailed notes to customer files if a client has specific vehicle preferences or requirements.',
      });
    }

    if (dynamicSlides.length < 5) {
      dynamicSlides.push({
        icon: '🛡️',
        badge: 'Data Security & Best Practices',
        badgeColor: 'bg-emerald-50 text-emerald-700 border-emerald-200',
        title: 'Account Security & Daily Best Practices',
        description: 'Follow company security guidelines to protect customer privacy and maintain smooth operations.',
        points: [
          { title: 'Secure Passwords', desc: 'Keep your personal password private. Never share staff credentials with other team members.' },
          { title: 'Role Gating', desc: 'You only have access to authorized tools. Contact your Tenant Administrator if you need new permissions.' },
          { title: 'End-of-Day Sign Out', desc: 'Always sign out of shared workplace terminals at the conclusion of your shift.' },
        ],
        proTip: 'If you encounter any operational questions, check with your supervisor or Tenant Administrator.',
      });
    }

    // Return exactly 5 slides for uniform experience
    return dynamicSlides.slice(0, 5);
  }, [activeRole, user, permissions]);

  if (!isOpen) return null;

  const currentSlide = slides[step - 1] || slides[0];

  const handleNextOrFinish = () => {
    if (step < 5) {
      setStep((s) => s + 1);
    } else {
      handleComplete();
    }
  };

  const handlePrev = () => {
    if (step > 1) {
      setStep((s) => s - 1);
    }
  };

  const handleComplete = () => {
    try {
      const guideKey = `welcome_guide_${user?._id || 'user'}_${activeRole}`;
      localStorage.setItem(guideKey, 'true');
    } catch {
      /* ignore storage errors */
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 backdrop-blur-xs p-3 sm:p-4 animate-in fade-in">
      <div className="w-full max-w-xl bg-white border border-slate-200/90 rounded-3xl shadow-2xl flex flex-col max-h-[92vh] overflow-hidden text-slate-900">
        {/* Header Bar */}
        <div className="p-4 sm:p-5 border-b border-slate-100 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-2xl bg-slate-100 text-xl">
              {currentSlide.icon}
            </span>
            <div>
              <div className="flex items-center gap-2">
                <h2 className="text-sm sm:text-base font-extrabold text-slate-900">
                  Role Welcome Guide
                </h2>
                <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full border ${currentSlide.badgeColor}`}>
                  {currentSlide.badge}
                </span>
              </div>
              <p className="text-[11px] text-slate-500 font-medium">
                Step {step} of 5 • {activeRole} Onboarding
              </p>
            </div>
          </div>

          <button
            onClick={onClose}
            className="h-8 w-8 rounded-xl bg-slate-100 text-slate-500 hover:bg-slate-200 hover:text-slate-900 flex items-center justify-center transition"
          >
            <Icon name="close" className="h-4 w-4" />
          </button>
        </div>

        {/* 5-Step Horizontal Progress Bar */}
        <div className="px-5 pt-3 pb-1 flex items-center gap-1.5 bg-slate-50/50">
          {[1, 2, 3, 4, 5].map((s) => (
            <button
              key={s}
              onClick={() => setStep(s)}
              // 24px hit area (WCAG 2.5.8); the visual segment stays 6px inside.
              className="group flex h-6 flex-1 items-center"
              title={`Jump to Step ${s}`}
            >
              <span
                className={`h-1.5 w-full rounded-full transition-all duration-300 ${
                  s <= step ? 'bg-amber-400 shadow-xs' : 'bg-slate-200 group-hover:bg-slate-300'
                }`}
              />
            </button>
          ))}
        </div>

        {/* Slide Content Area */}
        <div className="p-5 sm:p-6 overflow-y-auto space-y-4 flex-1">
          <div className="space-y-1 text-left">
            <h3 className="text-lg sm:text-xl font-black text-slate-900 tracking-tight">
              {currentSlide.title}
            </h3>
            <p className="text-xs sm:text-sm text-slate-600 leading-relaxed font-medium">
              {currentSlide.description}
            </p>
          </div>

          {/* 3 Core Points Cards */}
          <div className="space-y-2.5 pt-1">
            {currentSlide.points.map((pt, idx) => (
              <div
                key={idx}
                className="flex items-start gap-3 p-3 rounded-2xl bg-slate-50 border border-slate-200/70 hover:border-slate-300 transition"
              >
                <div className="h-6 w-6 rounded-xl bg-white border border-slate-200 text-emerald-600 font-black text-xs flex items-center justify-center shrink-0 shadow-xs">
                  ✓
                </div>
                <div className="space-y-0.5 text-left">
                  <h4 className="text-xs font-bold text-slate-900">{pt.title}</h4>
                  <p className="text-[11px] text-slate-600 font-medium leading-relaxed">{pt.desc}</p>
                </div>
              </div>
            ))}
          </div>

          {/* Pro Tip Callout Box */}
          <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200/80 text-left flex items-start gap-2.5">
            <span className="text-base shrink-0">💡</span>
            <p className="text-[11px] text-amber-900 font-semibold leading-relaxed">
              <strong className="font-extrabold text-amber-950">Pro Tip: </strong>
              {currentSlide.proTip}
            </p>
          </div>
        </div>

        {/* Footer Navigation Bar */}
        <div className="p-4 sm:p-5 border-t border-slate-100 bg-slate-50/50 flex items-center justify-between gap-3">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={handlePrev}
            disabled={step === 1}
            className="text-xs font-bold px-4 py-2"
          >
            ← Back
          </Button>

          <div className="text-xs text-slate-500 font-bold hidden sm:block">
            Step {step} of 5
          </div>

          <Button
            type="button"
            size="sm"
            onClick={handleNextOrFinish}
            className="bg-amber-400 hover:bg-amber-500 text-slate-950 font-extrabold text-xs px-5 py-2 rounded-xl shadow-xs border-none"
          >
            {step < 5 ? 'Next Slide →' : 'Finish & Get Started 🚀'}
          </Button>
        </div>
      </div>
    </div>
  );
};
