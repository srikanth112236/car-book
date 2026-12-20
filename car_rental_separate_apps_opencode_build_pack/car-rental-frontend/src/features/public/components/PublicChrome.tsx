import { useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Link, NavLink, useLocation } from 'react-router-dom';
import { PubIcon } from './primitives';
import { NewsletterForm } from './NewsletterForm';
import { useStorefront } from '../hooks/useStorefront';
import { LocaleCurrencyControls } from '@/shared/components/i18n/LocaleCurrencyControls';

const LINKS = [
  { label: 'Home', to: '/' },
  { label: 'Services', to: '/services' },
  { label: 'Fleet', to: '/fleet' },
  { label: 'Platform', to: '/saas' },
  { label: 'CaaS', to: '/caas' },
  { label: 'Pricing', to: '/pricing' },
  { label: 'Blog', to: '/blog' },
  { label: 'About', to: '/about' },
  { label: 'Contact', to: '/contact' },
];

export function PublicNav() {
  const [scrolled, setScrolled] = useState(false);
  const [open, setOpen] = useState(false);
  const location = useLocation();
  const { storefront, slug } = useStorefront();
  const brandName = storefront?.name || 'WheelHouse';
  const brandSub = storefront ? 'Verified marketplace' : 'Mobility';
  const brandHome = storefront && slug ? `/t/${encodeURIComponent(slug)}/marketplace` : '/';
  const brandLogo = storefront?.logoUrl ? (
    <img src={storefront.logoUrl} alt="" className="h-5 w-5 object-contain" />
  ) : (
    <PubIcon name="car" size={20} />
  );

  useEffect(() => {
    const onScroll = () => setScrolled(window.scrollY > 24);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  useEffect(() => {
    setOpen(false);
  }, [location.pathname]);

  useEffect(() => {
    document.body.style.overflow = open ? 'hidden' : '';
    return () => {
      document.body.style.overflow = '';
    };
  }, [open]);

  return (
    <>
      <header className={`pub-nav ${scrolled || open ? 'pub-nav-scrolled' : ''}`}>
        <div className="pub-container pub-nav-inner">
          <Link to={brandHome} className="pub-logo" aria-label={storefront ? `${brandName} home` : 'WheelHouse home'}>
            <span className="pub-logo-mark">
              {brandLogo}
            </span>
            <span className="max-w-[180px] truncate">
              {brandName}
              <span className="block text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--pub-ink-mute)]">
                {brandSub}
              </span>
            </span>
          </Link>

          <nav className="pub-nav-links" aria-label="Primary">
            {LINKS.map((link) => (
              <NavLink
                key={link.to}
                to={link.to}
                end={link.to === '/'}
                className={({ isActive }) => `pub-nav-link ${isActive ? 'pub-nav-link-active' : ''}`}
              >
                {link.label}
              </NavLink>
            ))}
          </nav>

          <div className="pub-nav-actions">
            <LocaleCurrencyControls compact tone="public" className="hidden lg:flex" />
            <Link to="/login" className="pub-nav-login">
              Staff login
            </Link>
            <Link to="/contact" className="pub-btn pub-btn-primary pub-btn-sm hidden sm:inline-flex">
              Get a quote
              <PubIcon name="arrow" size={15} />
            </Link>
            <button
              type="button"
              className="pub-burger"
              onClick={() => setOpen((v) => !v)}
              aria-label={open ? 'Close menu' : 'Open menu'}
              aria-expanded={open}
            >
              <PubIcon name={open ? 'close' : 'menu'} size={20} />
            </button>
          </div>
        </div>
      </header>

      <AnimatePresence>
        {open && (
          <motion.div
            className="pub-mobile-menu"
            initial={{ opacity: 0, y: -12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -12 }}
            transition={{ duration: 0.24 }}
          >
            <div className="flex items-center justify-between">
              <Link to={brandHome} onClick={() => setOpen(false)} className="pub-logo" aria-label={storefront ? `${brandName} home` : 'WheelHouse home'}>
                <span className="pub-logo-mark">
                  {brandLogo}
                </span>
                <span className="max-w-[200px] truncate">{brandName}</span>
              </Link>
              <button
                type="button"
                className="pub-burger"
                onClick={() => setOpen(false)}
                aria-label="Close menu"
              >
                <PubIcon name="close" size={20} />
              </button>
            </div>

            <nav className="mt-10 flex flex-col" aria-label="Mobile">
              {LINKS.map((link, index) => (
                <motion.div
                  key={link.to}
                  initial={{ opacity: 0, x: -16 }}
                  animate={{ opacity: 1, x: 0 }}
                  transition={{ delay: 0.05 + index * 0.04 }}
                >
                  <NavLink to={link.to} end={link.to === '/'} className="pub-mobile-link">
                    {link.label}
                    <PubIcon name="arrow" size={20} />
                  </NavLink>
                </motion.div>
              ))}
              <NavLink to="/login" className="pub-mobile-link text-[var(--pub-teal)]">
                Staff login
                <PubIcon name="arrow" size={20} />
              </NavLink>
            </nav>

            <div className="mt-auto space-y-4">
              <LocaleCurrencyControls compact tone="public" className="justify-center" />
              <Link to="/contact" className="pub-btn pub-btn-primary w-full">
                Get a quote
                <PubIcon name="arrow" size={17} />
              </Link>
              <p className="text-center text-xs text-[var(--pub-ink-mute)]">
                Available 24/7 · +91 90000 12345
              </p>
            </div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}

export function PublicFooter() {
  const openCookieSettings = () => {
    window.dispatchEvent(new Event('wh:open-cookie-settings'));
  };

  return (
    <footer className="pub-footer">
      <div className="pub-container">
        <div className="pub-footer-grid">
          <div>
            <Link to="/" className="pub-logo">
              <span className="pub-logo-mark">
                <PubIcon name="car" size={20} />
              </span>
              <span>
                WheelHouse
                <span className="block text-[10px] font-semibold uppercase tracking-[0.22em] text-[var(--pub-ink-mute)]">
                  Mobility
                </span>
              </span>
            </Link>
            <p className="mt-5 max-w-xs text-sm leading-relaxed text-[var(--pub-ink-soft)]">
              Premium self-drive, chauffeur and subscription mobility. A maintained fleet, transparent pricing and
              support that answers — every day of the year.
            </p>
            <NewsletterForm />
          </div>

          <div>
            <p className="pub-footer-heading">Explore</p>
            {[
              ['Home', '/'],
              ['Services', '/services'],
              ['Fleet', '/fleet'],
              ['Pricing', '/pricing'],
              ['Platform', '/saas'],
              ['CaaS', '/caas'],
            ].map(([label, to]) => (
              <Link key={to} to={to} className="pub-footer-link">
                {label}
              </Link>
            ))}
          </div>

          <div>
            <p className="pub-footer-heading">Company</p>
            {[
              ['About us', '/about'],
              ['Contact', '/contact'],
              ['FAQ', '/faq'],
              ['Journal', '/blog'],
              ['Staff login', '/login'],
              ['Customer portal', '/customer/login'],
            ].map(([label, to]) => (
              <Link key={to} to={to} className="pub-footer-link">
                {label}
              </Link>
            ))}
          </div>

          <div>
            <p className="pub-footer-heading">Legal</p>
            {[
              ['Privacy policy', '/privacy-policy'],
              ['Terms & conditions', '/terms-and-conditions'],
              ['Refund & cancellation', '/refund-cancellation-policy'],
              ['Data protection', '/data-protection-policy'],
              ['Cookie policy', '/cookie-policy'],
            ].map(([label, to]) => (
              <Link key={to} to={to} className="pub-footer-link">
                {label}
              </Link>
            ))}
            <button type="button" onClick={openCookieSettings} className="pub-footer-link text-left">
              Cookie settings
            </button>
          </div>

          <div>
            <p className="pub-footer-heading">Talk to us</p>
            <a href="tel:+919000012345" className="pub-footer-link flex items-center gap-2">
              <PubIcon name="phone" size={15} />
              +91 90000 12345
            </a>
            <a href="mailto:hello@wheelhouse.example" className="pub-footer-link flex items-center gap-2">
              <PubIcon name="mail" size={15} />
              hello@wheelhouse.example
            </a>
            <p className="mt-3 flex items-start gap-2 text-sm leading-relaxed text-[var(--pub-ink-soft)]">
              <PubIcon name="pin" size={15} className="mt-0.5" />
              Hitec City, Hyderabad
              <br />
              Bengaluru · Mumbai
            </p>
            <p className="mt-4 flex items-center gap-2 text-xs text-[var(--pub-ink-mute)]">
              <PubIcon name="clock" size={14} />
              Booking desk open 24/7
            </p>
          </div>
        </div>

        <div className="pub-footer-bottom">
          <p>© {new Date().getFullYear()} WheelHouse Mobility. All rights reserved.</p>
          <div className="flex flex-wrap gap-5">
            <Link to="/privacy-policy">Privacy</Link>
            <Link to="/terms-and-conditions">Terms</Link>
            <Link to="/refund-cancellation-policy">Cancellation</Link>
            <button type="button" onClick={openCookieSettings}>
              Cookies
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
