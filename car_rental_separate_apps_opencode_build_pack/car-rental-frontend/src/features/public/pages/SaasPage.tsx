import { Link } from 'react-router-dom';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem, TiltCard } from '../components/primitives';
import { OperatingSystemHero } from '../components/UniqueHeroes';
import { LeadForm } from '../components/LeadForm';
import {
  ComparisonTable,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  OutcomeGrid,
  PhotoGallery,
  StatsBand,
} from '../components/PublicSections';

const MODULES = [
  {
    icon: 'car',
    title: 'Fleet command centre',
    body: 'Every vehicle, status, odometer, fuel level, branch and document in one live view. Know what is available before a customer asks.',
  },
  {
    icon: 'booking',
    title: 'Bookings & dispatch',
    body: 'Availability, quotes, bookings, handover checklists, driver assignment and trip history without a spreadsheet in sight.',
  },
  {
    icon: 'crm',
    title: 'CRM & lead pipeline',
    body: 'Website enquiries land in the CRM, get scored and assigned, and move through a visible follow-up pipeline.',
  },
  {
    icon: 'finance',
    title: 'Finance & per-vehicle P&L',
    body: 'Payments, invoices, deposits and expenses recorded against the vehicle — so you see real margin, not just revenue.',
  },
  {
    icon: 'refresh',
    title: 'Subscriptions & renewals',
    body: 'Recurring plans, contract lifecycles, renewals and swaps managed from the same operating system.',
  },
  {
    icon: 'gauge',
    title: 'Reports & utilisation',
    body: 'Revenue, bookings, utilisation, expenses and net profit by vehicle, branch or period. Export when you need to.',
  },
  {
    icon: 'users',
    title: 'Roles & permissions',
    body: 'Owners, branch managers, sales, drivers and support each see the right workspace. Permissions are enforced server-side.',
  },
  {
    icon: 'bell',
    title: 'Notifications & alerts',
    body: 'Service reminders, document expiries, payment follow-ups and operational alerts routed to the right team.',
  },
  {
    icon: 'spark',
    title: 'AI-assisted decisions',
    body: 'Lead scoring, route and shift suggestions and natural-language operational summaries where they genuinely help.',
  },
];

const VEHICLE_HELP = [
  {
    title: 'Know the real status of every car',
    body: 'Available, reserved, on trip, in maintenance or off-road — updated by the team that is actually using it.',
  },
  {
    title: 'Catch maintenance before it becomes a breakdown',
    body: 'Service schedules, odometer readings, insurance and permit expiries surfaced as alerts instead of surprises.',
  },
  {
    title: 'See which cars actually make money',
    body: 'Record fuel, servicing, FASTag, insurance and vendor costs against each vehicle. Revenue becomes margin.',
  },
  {
    title: 'Hand over with a digital trail',
    body: 'Inspection checklists, photos, fuel level and odometer captured at pickup and return.',
  },
  {
    title: 'Keep documents rental-ready',
    body: 'Insurance, permits, fitness and registration files organised per vehicle with expiry visibility.',
  },
  {
    title: 'Give every branch the same standard',
    body: 'Branch-level access with a consolidated owner view across cities, without mixing customer data.',
  },
];

export function SaasPage() {
  return (
    <>
      <OperatingSystemHero />


      <section className="pub-section">
        <div className="pub-container grid gap-14 lg:grid-cols-[0.85fr_1.15fr] lg:items-start">
          <div className="lg:sticky lg:top-28">
            <SectionHeading
              eyebrow="Why it exists"
              title={
                <>
                  Rental businesses
                  <br />
                  run on <span className="pub-gold">details.</span>
                </>
              }
              body="A missed service date, an unrecorded expense, a lead with no follow-up, a car that is double-booked. The platform makes those details visible before they become expensive."
            />
            <div className="mt-8 space-y-3">
              {[
                'One source of truth for every vehicle and booking',
                'Real margin instead of gross revenue guesswork',
                'Role-based access across branches and teams',
                'A clean audit trail for handovers and money',
              ].map((point) => (
                <p key={point} className="pub-check">
                  <PubIcon name="check" size={16} />
                  {point}
                </p>
              ))}
            </div>
          </div>

          <Stagger className="grid gap-4 sm:grid-cols-2">
            {MODULES.map((module) => (
              <StaggerItem key={module.title}>
                <TiltCard className="h-full" intensity={4}>
                  <div className="pub-card pub-card-glow h-full">
                    <span className="pub-icon-tile">
                      <PubIcon name={module.icon} size={21} />
                    </span>
                    <h3 className="pub-h3 mt-5 text-lg">{module.title}</h3>
                    <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{module.body}</p>
                  </div>
                </TiltCard>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </section>

      <section className="pub-section pub-section-tight">
        <div className="pub-container">
          <div className="pub-platform-deep">
            <div className="pub-platform-deep-copy">
              <p className="pub-eyebrow pub-eyebrow-light">Fleet management, explained</p>
              <h2 className="pub-h2">
                What “managing a vehicle”
                <br />
                actually means.
              </h2>
              <p className="pub-body mt-5">
                It is not one screen. It is the daily loop of status, service, documents, utilisation, handover and
                money. The platform connects the loop so nothing falls between teams.
              </p>
              <Link to="/contact?service=SaaS%20platform%20demo" className="pub-btn pub-btn-primary mt-7">
                See it with your fleet data
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
            <div className="pub-platform-deep-grid">
              {VEHICLE_HELP.map((item) => (
                <div key={item.title} className="pub-platform-deep-item">
                  <PubIcon name="check" size={16} />
                  <div>
                    <p>{item.title}</p>
                    <span>{item.body}</span>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      <section className="pub-section">
        <div className="pub-container">
          <SectionHeading
            align="center"
            eyebrow="From enquiry to insight"
            title={
              <>
                One loop.
                <br />
                <span className="pub-teal">Less friction.</span>
              </>
            }
            body="The same system that captures a website lead can carry it through booking, handover, payment, expense and reporting."
          />

          <Stagger className="mt-12 grid gap-4 md:grid-cols-2 lg:grid-cols-4">
            {[
              {
                step: '01',
                title: 'Capture',
                body: 'Website enquiries, calls and walk-ins become leads with source, score and owner.',
              },
              {
                step: '02',
                title: 'Convert',
                body: 'Quote, check availability, confirm the booking and verify documents.',
              },
              {
                step: '03',
                title: 'Operate',
                body: 'Assign the vehicle and driver, complete the digital handover and track the trip.',
              },
              {
                step: '04',
                title: 'Learn',
                body: 'Record money in and out, then read utilisation and margin by vehicle.',
              },
            ].map((item) => (
              <StaggerItem key={item.step}>
                <div className="pub-card h-full">
                  <p className="font-mono text-xs font-bold tracking-[0.16em] text-[var(--pub-teal)]">
                    {item.step}
                  </p>
                  <h3 className="pub-h3 mt-3">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{item.body}</p>
                </div>
              </StaggerItem>
            ))}
          </Stagger>
        </div>
      </section>

      <section className="pub-section-tight">
        <div className="pub-container grid gap-10 lg:grid-cols-[1fr_1fr] lg:items-center">
          <Reveal>
            <div className="pub-card p-8">
              <span className="pub-icon-tile">
                <PubIcon name="shield" size={22} />
              </span>
              <h2 className="pub-h3 mt-6 text-2xl">Security is a product feature.</h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--pub-ink-soft)]">
                Authentication, server-side permissions, tenant isolation, audit logs and least-privilege access are
                part of the architecture — not an afterthought.
              </p>
              <ul className="mt-5 grid gap-2 sm:grid-cols-2">
                {[
                  'Tenant-scoped data',
                  'Server-enforced RBAC',
                  'Audit trails',
                  'Branch-level access',
                  'Session controls',
                  'Encrypted transport',
                ].map((item) => (
                  <li key={item} className="pub-check text-xs">
                    <PubIcon name="check" size={14} />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>

          <Reveal delay={0.1}>
            <div className="pub-card p-8">
              <span className="pub-icon-tile">
                <PubIcon name="clock" size={22} />
              </span>
              <h2 className="pub-h3 mt-6 text-2xl">Live in days, not quarters.</h2>
              <p className="mt-3 text-sm leading-relaxed text-[var(--pub-ink-soft)]">
                We start with your fleet list and booking flow, import the data, configure roles and branches, and
                train the team on the screens they will use every day.
              </p>
              <ul className="mt-5 grid gap-2 sm:grid-cols-2">
                {[
                  'Guided onboarding',
                  'Data import support',
                  'Role configuration',
                  'Team training',
                  'Demo environment',
                  'Ongoing support',
                ].map((item) => (
                  <li key={item} className="pub-check text-xs">
                    <PubIcon name="check" size={14} />
                    {item}
                  </li>
                ))}
              </ul>
            </div>
          </Reveal>
        </div>
      </section>

      <StatsBand
        stats={[
          { value: 9, label: 'Operating modules' },
          { value: 1, label: 'System of record' },
          { value: 100, suffix: '%', label: 'Server-enforced permissions' },
          { value: 24, suffix: '/7', label: 'Operational visibility' },
        ]}
      />

      <OutcomeGrid
        eyebrow="Who it is for"
        title={
          <>
            Built for teams
            <br />
            <span className="pub-teal">that run real cars.</span>
          </>
        }
        body="The console is shaped by our own rental operation. These are the teams that benefit most."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1000&q=80',
            alt: 'A rental fleet lined up',
            title: 'Rental operators',
            body: 'Replace spreadsheets with live status, bookings, handovers, expenses and per-vehicle margin.',
            to: '/contact?service=SaaS%20platform%20demo',
            cta: 'Book a demo',
          },
          {
            image:
              'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate fleet office',
            title: 'Corporate fleets',
            body: 'Give branches and departments the right access without mixing customer data or losing control.',
            to: '/contact?service=SaaS%20platform%20demo',
            cta: 'Talk to sales',
          },
          {
            image:
              'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=1000&q=80',
            alt: 'An electric car on a subscription plan',
            title: 'Subscription businesses',
            body: 'Manage recurring plans, renewals, swaps and contract lifecycles in the same operating system.',
            to: '/contact?service=SaaS%20platform%20demo',
            cta: 'See the workflow',
          },
        ]}
      />

      <ImageTextSection
        eyebrow="Vehicle management"
        title={
          <>
            Know every car,
            <br />
            <span className="pub-gold">every day.</span>
          </>
        }
        body="The fleet screen is not a list. It is the current operating picture: what is available, what is on rent, what is in service and what needs attention before the next booking."
        points={[
          'Status, branch and odometer in one view',
          'Service and document expiry alerts',
          'Handover photos and checklist history',
          'Utilisation by vehicle and branch',
        ]}
        image="https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A fleet vehicle being inspected and managed"
        badge="Live fleet picture"
        ctaTo="/contact?service=SaaS%20platform%20demo"
        ctaLabel="See it with your fleet"
      />

      <ImageTextSection
        reverse
        eyebrow="Finance"
        title={
          <>
            Revenue is not
            <br />
            <span className="pub-teal">the same as margin.</span>
          </>
        }
        body="A car can earn well and still lose money. Record fuel, servicing, FASTag, insurance and vendor costs against the vehicle, then read the real number in the same console."
        points={[
          'Payments, invoices and deposits in one ledger',
          'Expenses recorded against the vehicle',
          'Per-vehicle revenue, expenses and net profit',
          'Thirty-day financial summary for the owner',
        ]}
        image="https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A financial review of fleet performance"
        badge="Real margin, not guesswork"
        ctaTo="/contact?service=SaaS%20platform%20demo"
        ctaLabel="Book a finance walkthrough"
      />

      <JourneySteps
        eyebrow="Implementation"
        title={
          <>
            Live in days,
            <br />
            <span className="pub-teal">not quarters.</span>
          </>
        }
        body="We start with your fleet and booking flow, then configure the console around how your team actually works."
        steps={[
          { step: '01', icon: 'phone', title: 'Map the process', body: 'A working session on vehicles, branches, roles and the current booking flow.' },
          { step: '02', icon: 'car', title: 'Import the fleet', body: 'Vehicle list, documents, branches and opening balances brought into the console.' },
          { step: '03', icon: 'users', title: 'Configure roles', body: 'Owners, managers, sales, drivers and support get the right workspace.' },
          { step: '04', icon: 'gauge', title: 'Train and go live', body: 'Team training, a demo environment and support through the first live week.' },
        ]}
      />

      <ComparisonTable
        eyebrow="Before and after"
        title={
          <>
            From tabs
            <br />
            <span className="pub-gold">to one console.</span>
          </>
        }
        body="The point is not more software. It is fewer places for the truth to hide."
        columns={['Job', 'Spreadsheet world', 'WheelHouse platform']}
        rows={[
          ['Availability', 'Several tabs and a phone call', 'Live status by vehicle and branch'],
          ['Handover', 'Paper checklist in a folder', 'Digital checklist, photos and odometer'],
          ['Expenses', 'Reconciled at month-end', 'Recorded against the vehicle'],
          ['Margin', 'Revenue minus a rough guess', 'Revenue minus recorded expenses'],
          ['Permissions', 'Anyone with the file can edit', 'Server-enforced role-based access'],
        ]}
      />

      <PhotoGallery
        eyebrow="Inside the console"
        title={
          <>
            The work,
            <br />
            <span className="pub-teal">made visible.</span>
          </>
        }
        body="A few of the screens and teams that make the operating loop work."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1200&q=85',
            alt: 'A dashboard with fleet analytics',
            caption: 'Fleet & revenue overview',
          },
          {
            src: 'https://images.unsplash.com/photo-1521737604893-d14cc237f11d?auto=format&fit=crop&w=900&q=80',
            alt: 'An operations team reviewing work',
            caption: 'Operations team',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A vehicle in service',
            caption: 'Service & inspection',
          },
          {
            src: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=900&q=80',
            alt: 'A support desk',
            caption: 'Support queue',
          },
        ]}
      />

      <FaqSection
        eyebrow="Platform questions"
        title={
          <>
            What teams ask
            <br />
            <span className="pub-teal">before a demo.</span>
          </>
        }
        body="Data, roles, migration and day-to-day use — the short answers."
        faqs={[
          {
            q: 'Can we keep our current booking process?',
            a: 'We map the console to the process that works for your team, then remove the steps that only exist because of spreadsheets. The goal is a cleaner process, not a different business.',
          },
          {
            q: 'How is data separated between branches?',
            a: 'Every record is tenant-scoped and branch access is enforced on the server. Owners see the consolidated view; branch managers see their branch; drivers see their duty list.',
          },
          {
            q: 'Can we import our existing fleet?',
            a: 'Yes. We start with your vehicle list, documents, branches and opening balances, then configure roles and train the team.',
          },
          {
            q: 'Does it work without Redis or a payment gateway?',
            a: 'The core application runs without Redis. Payment and messaging providers are integrated where configured; the operational console remains usable.',
          },
          {
            q: 'How long does onboarding take?',
            a: 'A focused deployment is usually live in days, not months, depending on fleet size and the number of branches.',
          },
        ]}
      />

      <section className="pub-section-tight" id="demo">
        <div className="pub-container">
          <div className="pub-cta">
            <div className="pub-cta-grid" />
            <div className="relative z-10 grid gap-10 lg:grid-cols-[0.9fr_1.1fr] lg:items-center">
              <div className="pub-cta-copy">
                <p className="pub-eyebrow pub-eyebrow-light">Platform walkthrough</p>
                <h2 className="pub-h2">
                  Bring your fleet.
                  <br />
                  <span className="pub-gradient-text">We will show you the loop.</span>
                </h2>
                <p className="pub-body mt-5">
                  A 30-minute working session: your vehicle count, your branches, your current process. We will map it
                  to the console and answer the awkward questions.
                </p>
                <div className="mt-7 flex flex-wrap gap-3">
                  <Link to="/login" className="pub-btn pub-btn-ghost">
                    Staff login
                    <PubIcon name="arrow" size={16} />
                  </Link>
                  <a href="mailto:hello@wheelhouse.example" className="pub-btn pub-btn-ghost">
                    <PubIcon name="mail" size={16} />
                    Email the team
                  </a>
                </div>
              </div>
              <LeadForm
                title="Book a platform demo"
                subtitle="Tell us how many vehicles you manage and where you operate. We will set up a relevant walkthrough."
                defaultTripType="Platform demo"
                source="saas-demo"
              />
            </div>
          </div>
        </div>
      </section>
    </>
  );
}
