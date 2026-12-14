import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion, AnimatePresence } from 'framer-motion';
import { publicApi } from '../api/publicApi';
import { PubIcon } from './primitives';

const STORAGE_KEY = 'wh-cookie-consent-v1';
const ID_KEY = 'wh-consent-id';
const POLICY_VERSION = '2026-11-06';

interface ConsentChoice {
  necessary: boolean;
  analytics: boolean;
  marketing: boolean;
  savedAt: string;
  policyVersion: string;
}

function consentId() {
  try {
    const existing = localStorage.getItem(ID_KEY);
    if (existing) return existing;
    const id =
      typeof crypto !== 'undefined' && 'randomUUID' in crypto
        ? crypto.randomUUID()
        : `c-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
    localStorage.setItem(ID_KEY, id);
    return id;
  } catch {
    return `c-${Date.now()}`;
  }
}

export function CookieConsent() {
  const [visible, setVisible] = useState(false);
  const [managing, setManaging] = useState(false);
  const [analytics, setAnalytics] = useState(false);
  const [marketing, setMarketing] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    try {
      const existing = localStorage.getItem(STORAGE_KEY);
      if (existing) {
        const parsed = JSON.parse(existing) as ConsentChoice;
        setAnalytics(Boolean(parsed.analytics));
        setMarketing(Boolean(parsed.marketing));
        return;
      }
    } catch {
      /* show banner */
    }
    const timer = window.setTimeout(() => setVisible(true), 900);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    const open = () => {
      setManaging(true);
      setVisible(true);
    };
    window.addEventListener('wh:open-cookie-settings', open);
    return () => window.removeEventListener('wh:open-cookie-settings', open);
  }, []);

  const save = async (choice: Pick<ConsentChoice, 'analytics' | 'marketing'>) => {
    const payload: ConsentChoice = {
      necessary: true,
      analytics: choice.analytics,
      marketing: choice.marketing,
      savedAt: new Date().toISOString(),
      policyVersion: POLICY_VERSION,
    };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(payload));
    } catch {
      /* storage may be unavailable */
    }
    setSaving(true);
    try {
      await publicApi.saveConsent({
        consentId: consentId(),
        necessary: true,
        analytics: choice.analytics,
        marketing: choice.marketing,
        policyVersion: POLICY_VERSION,
      });
    } catch {
      /* the local preference still applies if the audit call fails */
    } finally {
      setSaving(false);
      setVisible(false);
      setManaging(false);
    }
  };

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          className="pub-cookie"
          initial={{ y: 40, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: 30, opacity: 0 }}
          transition={{ duration: 0.3, ease: [0.16, 1, 0.3, 1] }}
          role="dialog"
          aria-label="Cookie preferences"
        >
          <div className="pub-cookie-inner">
            <div className="pub-cookie-icon">
              <PubIcon name="shield" size={20} />
            </div>
            <div className="min-w-0 flex-1">
              <p className="pub-cookie-title">Your privacy, your choice.</p>
              <p className="pub-cookie-copy">
                We use essential cookies to run the site and optional analytics to improve it. Read the{' '}
                <Link to="/cookie-policy">cookie policy</Link>.
              </p>

              {managing && (
                <div className="pub-cookie-options">
                  <label className="pub-cookie-option">
                    <span>
                      <strong>Essential</strong>
                      <small>Required for the site to function.</small>
                    </span>
                    <input type="checkbox" checked disabled />
                  </label>
                  <label className="pub-cookie-option">
                    <span>
                      <strong>Analytics</strong>
                      <small>Helps us understand which pages are useful.</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={analytics}
                      onChange={(event) => setAnalytics(event.target.checked)}
                    />
                  </label>
                  <label className="pub-cookie-option">
                    <span>
                      <strong>Marketing</strong>
                      <small>Measures campaigns and relevant messages.</small>
                    </span>
                    <input
                      type="checkbox"
                      checked={marketing}
                      onChange={(event) => setMarketing(event.target.checked)}
                    />
                  </label>
                </div>
              )}

              <div className="pub-cookie-actions">
                {managing ? (
                  <>
                    <button
                      type="button"
                      className="pub-btn pub-btn-primary pub-btn-sm"
                      disabled={saving}
                      onClick={() => save({ analytics, marketing })}
                    >
                      {saving ? 'Saving…' : 'Save preferences'}
                    </button>
                    <button
                      type="button"
                      className="pub-btn pub-btn-ghost pub-btn-sm"
                      onClick={() => {
                        setAnalytics(false);
                        setMarketing(false);
                        void save({ analytics: false, marketing: false });
                      }}
                    >
                      Essential only
                    </button>
                  </>
                ) : (
                  <>
                    <button
                      type="button"
                      className="pub-btn pub-btn-primary pub-btn-sm"
                      onClick={() => void save({ analytics: true, marketing: true })}
                    >
                      Accept all
                    </button>
                    <button
                      type="button"
                      className="pub-btn pub-btn-ghost pub-btn-sm"
                      onClick={() => void save({ analytics: false, marketing: false })}
                    >
                      Essential only
                    </button>
                    <button
                      type="button"
                      className="pub-link-button"
                      onClick={() => setManaging(true)}
                    >
                      Manage preferences
                    </button>
                  </>
                )}
              </div>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
