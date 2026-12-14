import { Link } from 'react-router-dom';
import type { PricingPlan } from '@/features/content/types';
import { PubIcon } from './primitives';

export function PricingCard({ plan }: { plan: PricingPlan }) {
  const className = `pub-plan h-full ${plan.featured ? 'pub-plan-featured' : ''}`;
  const content = (
    <>
      {plan.badge && (
        <span className="pub-plan-badge">{plan.badge}</span>
      )}
      <p className="pub-plan-eyebrow">{plan.name}</p>
      <div className="mt-4 flex items-end gap-2">
        <span className="pub-plan-price">
          <span className="text-lg font-bold text-[var(--pub-ink-soft)]">₹</span>
          {Number(plan.price).toLocaleString('en-IN')}
        </span>
      </div>
      <p className="mt-1 text-xs text-[var(--pub-ink-mute)]">{plan.period}</p>
      <p className="mt-5 text-sm leading-relaxed text-[var(--pub-ink-soft)]">{plan.description}</p>

      <ul className="mt-6 space-y-2.5">
        {plan.features.map((feature) => (
          <li key={feature} className="pub-check">
            <PubIcon name="check" size={15} />
            {feature}
          </li>
        ))}
      </ul>

      <span className={`pub-btn mt-7 w-full ${plan.featured ? 'pub-btn-primary' : 'pub-btn-ghost'}`}>
        {plan.ctaLabel || 'Get a quote'}
        <PubIcon name="arrow" size={16} />
      </span>
    </>
  );

  if (plan.ctaHref?.startsWith('http')) {
    return (
      <a href={plan.ctaHref} target="_blank" rel="noreferrer" className={className}>
        {content}
      </a>
    );
  }

  return (
    <Link to={plan.ctaHref || '/contact'} className={className}>
      {content}
    </Link>
  );
}
