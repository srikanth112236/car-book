import { useState } from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { FAQS } from '../data';
import { PubIcon, Reveal, SectionHeading } from '../components/primitives';
import { AnswerAtlasHero } from '../components/UniqueHeroes';
import {
  ComparisonTable,
  CoverageSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  PhotoGallery,
  ValueGrid,
} from '../components/PublicSections';

export function FaqPage() {
  const [open, setOpen] = useState<number | null>(0);

  return (
    <>
      <AnswerAtlasHero />


      <section className="pub-section-tight" id="faq-list">
        <div className="pub-container grid gap-12 lg:grid-cols-[0.75fr_1.25fr] lg:items-start">
          <div className="lg:sticky lg:top-28">
            <SectionHeading
              eyebrow="Help centre"
              title={
                <>
                  Still unsure?
                  <br />
                  <span className="pub-teal">Just ask.</span>
                </>
              }
              body="Our advisors answer policy questions all day — no booking required."
            />
            <div className="mt-6 space-y-3">
              <a href="tel:+919000012345" className="pub-btn pub-btn-ghost w-full justify-start">
                <PubIcon name="phone" size={16} />
                +91 90000 12345
              </a>
              <a href="mailto:hello@wheelhouse.example" className="pub-btn pub-btn-ghost w-full justify-start">
                <PubIcon name="mail" size={16} />
                hello@wheelhouse.example
              </a>
              <Link to="/contact" className="pub-btn pub-btn-primary w-full">
                Send an enquiry
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          </div>

          <Reveal>
            <div className="pub-faq-list">
              {FAQS.map((faq, index) => {
                const isOpen = open === index;
                return (
                  <div key={faq.q} className="pub-faq-item">
                    <button
                      type="button"
                      className={`pub-faq-trigger ${isOpen ? 'pub-faq-open' : ''}`}
                      onClick={() => setOpen(isOpen ? null : index)}
                      aria-expanded={isOpen}
                    >
                      {faq.q}
                      <PubIcon name="plus" size={18} />
                    </button>
                    <AnimatePresence initial={false}>
                      {isOpen && (
                        <motion.div
                          className="pub-faq-answer"
                          initial={{ height: 0, opacity: 0 }}
                          animate={{ height: 'auto', opacity: 1 }}
                          exit={{ height: 0, opacity: 0 }}
                          transition={{ duration: 0.28, ease: [0.16, 1, 0.3, 1] }}
                        >
                          <p className="pb-6 pr-8">{faq.a}</p>
                        </motion.div>
                      )}
                    </AnimatePresence>
                  </div>
                );
              })}
            </div>
          </Reveal>
        </div>
      </section>

      <ValueGrid
        eyebrow="How we help"
        title={
          <>
            Clear answers,
            <br />
            <span className="pub-teal">before you commit.</span>
          </>
        }
        body="A rental should not require deciphering fine print. These are the things we make explicit."
        values={[
          { icon: 'shield', title: 'Documents upfront', body: 'A clear list of what to carry, before you pay or pack.' },
          { icon: 'gauge', title: 'Deposit clarity', body: 'How the deposit works, what can be deducted and when it is released.' },
          { icon: 'fuel', title: 'Fuel policy', body: 'The level at pickup, the level expected at return and what happens if it differs.' },
          { icon: 'refresh', title: 'Cancellation rules', body: 'The free window, late-cancellation charge and refund timeline.' },
          { icon: 'car', title: 'Outstation support', body: 'Permits, route planning and roadside cover for inter-city trips.' },
          { icon: 'phone', title: 'A human to ask', body: 'Policy questions answered by the booking desk, not a bot.' },
        ]}
      />

      <ImageTextSection
        eyebrow="Documents & eligibility"
        title={
          <>
            The boring part,
            <br />
            <span className="pub-gold">made simple.</span>
          </>
        }
        body="You will need a valid driving licence, a government-issued ID and a payment method for the deposit. International guests may need an International Driving Permit. We verify documents online before pickup so the handover stays quick."
        points={[
          'Driving licence and identity verification',
          'Secure document handling and limited access',
          'Deposit authorisation or payment at pickup',
          'Digital agreement and handover checklist',
        ]}
        image="https://images.unsplash.com/photo-1450101499163-c8848c66ca85?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A customer reviewing rental documents"
        badge="Digital, not photocopied"
        ctaTo="/contact"
        ctaLabel="Ask a document question"
      />

      <ImageTextSection
        reverse
        eyebrow="Payments & deposits"
        title={
          <>
            What you pay,
            <br />
            <span className="pub-teal">and what comes back.</span>
          </>
        }
        body="A refundable security deposit is authorised or collected at pickup. It is released after the car is returned and inspected, minus any agreed charges for damage, fuel, tolls, fines or extra kilometres."
        points={[
          'Deposit amount shown before confirmation',
          'Refund timeline usually 3–5 working days',
          'Fuel, tolls and challans clearly assigned',
          'Written breakdown of any deduction',
        ]}
        image="https://images.unsplash.com/photo-1554224155-6726b3ff858f?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A payment and deposit review"
        badge="Clear deposit terms"
        ctaTo="/refund-cancellation-policy"
        ctaLabel="Read the refund policy"
      />

      <JourneySteps
        eyebrow="Booking basics"
        title={
          <>
            How a booking
            <br />
            <span className="pub-teal">actually works.</span>
          </>
        }
        body="The short version of the process, from first enquiry to return."
        steps={[
          { step: '01', icon: 'phone', title: 'Enquire', body: 'Share dates, route and car preference. No deposit needed to get a quote.' },
          { step: '02', icon: 'gauge', title: 'Quote', body: 'Receive a fixed, itemised quote valid for 48 hours.' },
          { step: '03', icon: 'shield', title: 'Verify', body: 'Upload licence and ID, pay the deposit and confirm.' },
          { step: '04', icon: 'key', title: 'Drive', body: 'Doorstep handover, digital checklist and support for the trip.' },
        ]}
      />

      <ComparisonTable
        eyebrow="Rental vs subscription"
        title={
          <>
            Two ways to
            <br />
            <span className="pub-gold">use a car.</span>
          </>
        }
        body="A day rental and a monthly subscription solve different problems."
        columns={['Question', 'Day rental', 'Subscription']}
        rows={[
          ['Commitment', 'A day or a trip', 'A monthly plan'],
          ['Insurance & servicing', 'Included in the rate', 'Included in the plan'],
          ['Vehicle choice', 'Pick per trip', 'Monthly model swap'],
          ['Best for', 'Occasional use, trips, guests', 'Replacing a second car'],
          ['Fuel & tolls', 'Customer pays', 'Customer pays'],
        ]}
      />

      <OutcomeGrid
        eyebrow="Who we help"
        title={
          <>
            Different questions,
            <br />
            <span className="pub-teal">same clarity.</span>
          </>
        }
        body="The policy should make sense whether you are renting for a weekend or managing a corporate account."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1502877338535-766e1452684a?auto=format&fit=crop&w=1000&q=80',
            alt: 'A car for a weekend trip',
            title: 'First-time renters',
            body: 'What to carry, how the deposit works and what happens if plans change.',
            to: '/contact',
            cta: 'Ask a question',
          },
          {
            image:
              'https://images.unsplash.com/photo-1549317661-bd32c8ce0db2?auto=format&fit=crop&w=1000&q=80',
            alt: 'An SUV for a family trip',
            title: 'Families',
            body: 'Child seats, luggage, outstation permits and long-trip support.',
            to: '/fleet?category=SUV',
            cta: 'View family cars',
          },
          {
            image:
              'https://images.unsplash.com/photo-1497366754035-f200968a6e72?auto=format&fit=crop&w=1000&q=80',
            alt: 'A corporate travel desk',
            title: 'Corporate travel',
            body: 'Consolidated billing, cost-centre reports and a dedicated account manager.',
            to: '/contact?service=Corporate%20Mobility',
            cta: 'Talk to sales',
          },
        ]}
      />

      <CoverageSection
        eyebrow="Where we operate"
        title={
          <>
            Local rules,
            <br />
            <span className="pub-teal">same standard.</span>
          </>
        }
        body="Delivery coverage and airport routines differ by city. The booking desk confirms the exact handover point before you pay."
      />

      <PhotoGallery
        eyebrow="The experience"
        title={
          <>
            What you are
            <br />
            <span className="pub-gold">actually booking.</span>
          </>
        }
        body="A prepared car, a clear handover and a support line that answers."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=1200&q=85',
            alt: 'A car handover on a city street',
            caption: 'Doorstep handover',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A car being inspected',
            caption: 'Pre-trip inspection',
          },
          {
            src: 'https://images.unsplash.com/photo-1436491865332-7a61a109cc05?auto=format&fit=crop&w=900&q=80',
            alt: 'An airport terminal',
            caption: 'Airport pickups',
          },
          {
            src: 'https://images.unsplash.com/photo-1556761175-b413da4baf72?auto=format&fit=crop&w=900&q=80',
            alt: 'A support advisor',
            caption: 'A human on call',
          },
        ]}
      />

      <LeadCtaSection
        eyebrow="Question not answered?"
        title={
          <>
            Ask the
            <br />
            <span className="pub-gradient-text">booking desk.</span>
          </>
        }
        body="Send the question and we will reply with a straight answer. No booking required."
        points={[
          'A real advisor, not a bot',
          'Usually answered within 15 minutes during business hours',
          'No obligation and no pushy follow-ups',
        ]}
        source="faq-final-cta"
        formTitle="Ask a question"
        formSubtitle="Tell us what you need to know."
      />
    </>
  );
}
