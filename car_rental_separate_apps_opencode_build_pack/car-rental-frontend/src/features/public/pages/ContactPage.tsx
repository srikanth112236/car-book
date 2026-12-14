import { useSearchParams, Link } from 'react-router-dom';
import { FAQS, VEHICLES } from '../data';
import { PubIcon, Reveal, SectionHeading } from '../components/primitives';
import { ConciergeHero } from '../components/UniqueHeroes';
import { LeadForm } from '../components/LeadForm';
import {
  ComparisonTable,
  CoverageSection,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  PhotoGallery,
  ValueGrid,
} from '../components/PublicSections';

function tripTypeFromService(service: string) {
  const value = service.toLowerCase();
  if (value.includes('self')) return 'Self-drive';
  if (value.includes('chauffeur') || value.includes('executive')) return 'With chauffeur';
  if (value.includes('corporate')) return 'Corporate';
  if (value.includes('subscription') || value.includes('subscribe')) return 'Subscription';
  if (value.includes('airport')) return 'Airport transfer';
  if (value.includes('wedding') || value.includes('event')) return 'Wedding / event';
  if (value.includes('platform') || value.includes('saas')) return 'Platform demo';
  if (value.includes('city')) return 'Self-drive';
  return '';
}

const CHANNELS = [
  {
    icon: 'phone',
    label: 'Booking desk',
    value: '+91 90000 12345',
    href: 'tel:+919000012345',
    note: 'Open 24/7, every day of the year.',
  },
  {
    icon: 'mail',
    label: 'Email',
    value: 'hello@wheelhouse.example',
    href: 'mailto:hello@wheelhouse.example',
    note: 'Replies within one business hour.',
  },
  {
    icon: 'pin',
    label: 'Head office',
    value: 'Hitec City, Hyderabad',
    href: '#top',
    note: 'Delivery across Hyderabad, Bengaluru and Mumbai.',
  },
];

export function ContactPage() {
  const [params] = useSearchParams();
  const vehicle = params.get('vehicle') ?? '';
  const service = params.get('service') ?? '';
  const pickup = params.get('pickup') ?? '';
  const date = params.get('date') ?? '';
  const mode = params.get('mode') ?? '';
  const vehicleRecord = VEHICLES.find(
    (item) => item.id === vehicle || item.name.toLowerCase() === vehicle.toLowerCase(),
  );
  const selectedVehicle = vehicleRecord?.name ?? '';
  const selectedCategory =
    vehicleRecord?.category ?? (['Sedan', 'SUV', 'Luxury', 'Electric', 'Tempo'].includes(vehicle) ? vehicle : '');
  const tripType = mode === 'chauffeur' ? 'With chauffeur' : mode === 'self-drive' ? 'Self-drive' : tripTypeFromService(service);

  return (
    <>
      <ConciergeHero />


      <section className="pub-section-tight" id="contact-form">
        <div className="pub-container grid gap-10 lg:grid-cols-[1fr_1.15fr] lg:items-start">
          <div className="space-y-4">
            {CHANNELS.map((channel, index) => (
              <Reveal key={channel.label} delay={index * 0.07}>
                <a href={channel.href} className="pub-card flex items-start gap-4 transition hover:border-[rgba(15,118,110,0.35)]">
                  <span className="pub-icon-tile">
                    <PubIcon name={channel.icon} size={20} />
                  </span>
                  <span>
                    <span className="block text-[10px] font-bold uppercase tracking-[0.14em] text-[var(--pub-ink-mute)]">
                      {channel.label}
                    </span>
                    <span className="mt-1 block text-base font-bold">{channel.value}</span>
                    <span className="mt-1 block text-xs text-[var(--pub-ink-soft)]">{channel.note}</span>
                  </span>
                </a>
              </Reveal>
            ))}

            <Reveal delay={0.24}>
              <div className="pub-card">
                <SectionHeading
                  eyebrow="Response promise"
                  title={<span className="text-xl">A human, not a queue.</span>}
                  body="Enquiries received during business hours are answered within 15 minutes. Overnight requests are answered first thing."
                />
                <div className="mt-5 flex flex-wrap gap-3">
                  <Link to="/faq" className="pub-btn pub-btn-ghost pub-btn-sm">
                    Read the FAQ
                    <PubIcon name="arrow" size={15} />
                  </Link>
                  <Link to="/fleet" className="pub-btn pub-btn-ghost pub-btn-sm">
                    Browse cars
                    <PubIcon name="arrow" size={15} />
                  </Link>
                </div>
              </div>
            </Reveal>

            <Reveal delay={0.3}>
              <div className="overflow-hidden rounded-3xl border border-[var(--pub-line)]">
                <div className="pub-map">
                  <div className="pub-hero-grid opacity-60" />
                  <div className="absolute inset-0 grid place-items-center">
                    <div className="pub-map-card">
                      <span className="pub-icon-tile" style={{ width: 38, height: 38, borderRadius: 11 }}>
                        <PubIcon name="pin" size={18} />
                      </span>
                      <div>
                        <p className="text-sm font-bold">Hyderabad · Bengaluru · Mumbai</p>
                        <p className="text-xs text-[var(--pub-ink-mute)]">Doorstep delivery within city limits</p>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            </Reveal>
          </div>

          <div className="lg:sticky lg:top-24">
            <LeadForm
              defaultVehicleCategory={selectedCategory}
              defaultVehicle={selectedVehicle}
              defaultTripType={tripType}
              defaultPickup={pickup}
              defaultTravelDate={date}
              title={
                selectedVehicle
                  ? `Enquire: ${selectedVehicle}${service ? ` — ${service}` : ''}`
                  : service
                    ? `Enquire: ${service}`
                    : 'Get a fixed quote'
              }
              subtitle="One short form. A real advisor replies - no obligation, no pushy follow-ups."
              source={service ? 'contact-service' : selectedVehicle ? 'contact-vehicle' : 'contact'}
            />
          </div>
        </div>
      </section>

      <ValueGrid
        eyebrow="How we help"
        title={
          <>
            Support before,
            <br />
            <span className="pub-teal">during and after.</span>
          </>
        }
        body="The booking desk is not a handoff to a call centre. The same team can answer a policy question, change a car or dispatch help."
        values={[
          { icon: 'phone', title: 'A real advisor', body: 'One person owns your enquiry and follows it through to the handover.' },
          { icon: 'clock', title: 'Fast response', body: 'Business-hour enquiries answered in about 15 minutes. Overnight requests first thing.' },
          { icon: 'shield', title: 'Clear policy', body: 'Documents, deposit, fuel and cancellation explained before you pay.' },
          { icon: 'refresh', title: 'Easy changes', body: 'Change dates, extend a trip or swap a car subject to availability.' },
          { icon: 'car', title: 'Doorstep delivery', body: 'Delivery within city limits, airport meets and hotel handovers.' },
          { icon: 'briefcase', title: 'Corporate desk', body: 'A dedicated account manager for recurring guest and employee travel.' },
        ]}
      />

      <ComparisonTable
        eyebrow="Choose a channel"
        title={
          <>
            The fastest way
            <br />
            <span className="pub-teal">to reach us.</span>
          </>
        }
        body="Different requests move faster through different channels."
        columns={['Channel', 'Best for', 'Typical response']}
        rows={[
          ['Phone', 'Active trip support, urgent changes', 'Immediate during desk hours'],
          ['Enquiry form', 'Quotes, availability, trip planning', 'About 15 minutes in business hours'],
          ['Email', 'Documents, invoices, corporate accounts', 'Within one business hour'],
        ]}
      />

      <ImageTextSection
        eyebrow="Talk to a person"
        title={
          <>
            No chatbot loop.
            <br />
            <span className="pub-gold">No ticket number.</span>
          </>
        }
        body="Rental problems are usually time-sensitive. A flat tyre at midnight or a meeting that moved across town needs a person who can act, not a form that promises a call back."
        points={[
          '24/7 phone access for active trips',
          'Roadside assistance dispatched by our team',
          'Direct support for corporate travel desks',
          'A clear escalation path if something goes wrong',
        ]}
        image="https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A support advisor taking a customer call"
        badge="People, not scripts"
        ctaTo="/faq"
        ctaLabel="Read the FAQ"
      />

      <JourneySteps
        eyebrow="What happens next"
        title={
          <>
            After you
            <br />
            <span className="pub-teal">press send.</span>
          </>
        }
        body="A short, predictable loop. No mystery status updates."
        steps={[
          { step: '01', icon: 'mail', title: 'We receive it', body: 'Your enquiry lands with the booking desk and is assigned to an advisor.' },
          { step: '02', icon: 'phone', title: 'We call you', body: 'Usually within 15 minutes to confirm dates, route and car preference.' },
          { step: '03', icon: 'gauge', title: 'You get a quote', body: 'A fixed, itemised quote with inclusions and deposit.' },
          { step: '04', icon: 'key', title: 'We deliver', body: 'Once confirmed and verified, the car arrives prepared for the trip.' },
        ]}
      />

      <OutcomeGrid
        eyebrow="Who to contact"
        title={
          <>
            The right desk
            <br />
            <span className="pub-teal">for the question.</span>
          </>
        }
        body="A quick guide to the fastest route for the most common requests."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1000&q=80',
            alt: 'A car ready for pickup',
            title: 'New booking',
            body: 'Dates, route, car preference or a specific model request.',
            to: '/fleet',
            cta: 'Browse the fleet',
          },
          {
            image:
              'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate travel desk',
            title: 'Corporate account',
            body: 'Guest travel, employee mobility, consolidated billing and cost-centre reports.',
            to: '/contact?service=Corporate%20Mobility',
            cta: 'Talk to sales',
          },
          {
            image:
              'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A support advisor with a headset',
            title: 'Active trip support',
            body: 'Breakdowns, changes or an urgent question while a car is on rent.',
            to: 'tel:+919000012345',
            cta: 'Call the desk',
          },
        ]}
      />

      <CoverageSection
        eyebrow="Delivery coverage"
        title={
          <>
            We deliver
            <br />
            <span className="pub-teal">to your door.</span>
          </>
        }
        body="Within city limits, our team delivers the car prepared and documented. Airport, hotel and outstation handovers arranged on request."
      />

      <PhotoGallery
        eyebrow="The handover"
        title={
          <>
            The first five
            <br />
            <span className="pub-gold">minutes.</span>
          </>
        }
        body="A clean car, a short walkthrough and a phone number that works."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1200&q=85',
            alt: 'A car handover on a city street',
            caption: 'Doorstep handover',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A car being inspected',
            caption: 'Inspection',
          },
          {
            src: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=900&q=80',
            alt: 'An airport terminal',
            caption: 'Airport transfers',
          },
          {
            src: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=900&q=80',
            alt: 'A customer support desk',
            caption: 'Support desk',
          },
        ]}
      />

      <FaqSection
        eyebrow="Contact questions"
        title={
          <>
            Before you
            <br />
            <span className="pub-teal">get in touch.</span>
          </>
        }
        body="The quick answers to the things people ask before sending an enquiry."
        faqs={FAQS.slice(0, 4)}
      />

      <LeadCtaSection
        eyebrow="Prefer to write it down?"
        title={
          <>
            Send the details.
            <br />
            <span className="pub-gradient-text">We will call you.</span>
          </>
        }
        body="One short form is enough. An advisor will come back with a fixed quote, not a marketing sequence."
        points={[
          'Response within about 15 minutes during business hours',
          'No obligation and no deposit to get a quote',
          'Your details are used only to answer the enquiry',
        ]}
        source="contact-bottom-cta"
        formTitle="Send an enquiry"
        formSubtitle="Tell us the journey and we will take it from there."
        secondaryTo="/faq"
        secondaryLabel="Read the FAQ"
      />
    </>
  );
}
