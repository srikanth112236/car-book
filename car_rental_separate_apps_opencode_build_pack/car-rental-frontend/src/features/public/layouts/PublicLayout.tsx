import { useEffect } from 'react';
import { Outlet, useLocation } from 'react-router-dom';
import { motion, useScroll, useSpring } from 'framer-motion';
import { PublicFooter, PublicNav } from '../components/PublicChrome';
import { CookieConsent } from '../components/CookieConsent';
import { SmoothScroll } from '../components/SmoothScroll';
import { ScrollFX } from '../components/ScrollFX';
import '../public.css';

const META: Record<string, { title: string; description: string }> = {
  '/': {
    title: 'WheelHouse Mobility — Premium car rentals, chauffeurs & subscriptions',
    description:
      'Premium self-drive rentals, verified chauffeurs, corporate mobility and all-inclusive car subscriptions. Transparent pricing, doorstep handover and 24/7 support.',
  },
  '/services': {
    title: 'Services — Self-drive, chauffeur, corporate & subscriptions | WheelHouse',
    description:
      'Six ways to move: self-drive rentals, chauffeur-driven executive travel, corporate mobility, car subscriptions, airport transfers and wedding fleets.',
  },
  '/fleet': {
    title: 'Fleet — Luxury sedans, SUVs and electric cars | WheelHouse',
    description:
      'Explore the WheelHouse fleet of luxury sedans, SUVs, electric cars and tempo travellers. Detailed specs and day rates for every journey.',
  },
  '/pricing': {
    title: 'Pricing — Day rates and monthly subscriptions | WheelHouse',
    description:
      'Clear day rates and all-inclusive monthly subscription plans. No hidden charges, refundable deposits and corporate invoicing available.',
  },
  '/about': {
    title: 'About WheelHouse Mobility',
    description:
      'Our story, our standards and the people behind a fleet built on punctuality, transparency and genuinely maintained cars.',
  },
  '/contact': {
    title: 'Contact & booking enquiry | WheelHouse Mobility',
    description:
      'Tell us about your journey and get a fixed quote within 15 minutes. Call, email or send an enquiry — our booking desk is open 24/7.',
  },
  '/faq': {
    title: 'Frequently asked questions | WheelHouse Mobility',
    description:
      'Documents, deposits, fuel policy, outstation permits, subscription inclusions and cancellation rules — answered.',
  },
  '/saas': {
    title: 'Fleet management platform | WheelHouse Mobility',
    description:
      'The operating system behind the fleet: vehicles, bookings, CRM, finance, subscriptions and reports in one server-enforced console.',
  },
  '/caas': {
    title: 'Car-as-a-Service subscriptions | WheelHouse Mobility',
    description:
      'One monthly plan with insurance, servicing, maintenance and roadside support included. Swap the car when life changes. Request a CaaS plan.',
  },
  '/blog': {
    title: 'The WheelHouse Journal — Guides, fleet notes & operating advice',
    description:
      'Practical guides for renters and operators: choosing the right car, road-trip planning, fleet management and the details behind a reliable rental.',
  },
  '/privacy-policy': {
    title: 'Privacy Policy | WheelHouse Mobility',
    description:
      'How WheelHouse Mobility collects, uses, stores and protects personal information across the website, bookings and customer support.',
  },
  '/terms-and-conditions': {
    title: 'Terms & Conditions | WheelHouse Mobility',
    description:
      'The terms that apply when you use the WheelHouse website, request a quote or rent a vehicle.',
  },
  '/refund-cancellation-policy': {
    title: 'Refund & Cancellation Policy | WheelHouse Mobility',
    description:
      'How cancellations, rescheduling, no-shows and refunds work for rentals, chauffeur bookings and subscriptions.',
  },
  '/data-protection-policy': {
    title: 'Data Protection Policy | WheelHouse Mobility',
    description:
      'Our data protection principles, identity document handling, security controls and the rights available to you.',
  },
  '/cookie-policy': {
    title: 'Cookie Policy | WheelHouse Mobility',
    description:
      'What cookies and similar technologies WheelHouse uses, why we use them and how to manage your preferences.',
  },
};

export function PublicLayout() {
  const location = useLocation();
  const { scrollYProgress } = useScroll();
  const progress = useSpring(scrollYProgress, { stiffness: 120, damping: 24, restDelta: 0.001 });

  useEffect(() => {
    const meta =
      META[location.pathname] ??
      (location.pathname.startsWith('/blog/')
        ? {
            title: 'The WheelHouse Journal | WheelHouse Mobility',
            description: 'Practical guides, operating notes and honest advice from the WheelHouse fleet team.',
          }
        : location.pathname.startsWith('/fleet/')
          ? {
              title: 'Fleet details | WheelHouse Mobility',
              description: 'Vehicle specifications, self-drive and chauffeur options, and a fixed quote request.',
            }
          : META['/']);
    document.title = meta.title;

    const description = document.querySelector('meta[name="description"]');
    if (description) description.setAttribute('content', meta.description);

    const theme = document.querySelector('meta[name="theme-color"]');
    if (theme) theme.setAttribute('content', '#f7f4ee');
  }, [location.pathname]);

  return (
    <div className="pub-root" id="top">
      <SmoothScroll />
      <ScrollFX />
      <motion.div className="pub-scroll-progress" style={{ scaleX: progress }} />

      <a
        href="#pub-main"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-[200] focus:rounded-lg focus:bg-[var(--pub-gold)] focus:px-4 focus:py-2 focus:text-sm focus:font-bold focus:text-black"
      >
        Skip to content
      </a>

      <PublicNav />
      <main id="pub-main">
        <Outlet />
      </main>
      <PublicFooter />
      <CookieConsent />
    </div>
  );
}
