import { Link } from 'react-router-dom';
import { LEGAL_DOCS, getLegalDoc } from '../legal';
import { PubIcon, Reveal } from '../components/primitives';
import { TrustCentreHero } from '../components/UniqueHeroes';

function sectionId(heading: string) {
  return heading
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function LegalPage({ slug }: { slug: string }) {
  const doc = getLegalDoc(slug);

  if (!doc) {
    return (
      <section className="pub-page-hero">
        <div className="pub-container relative z-10">
          <h1 className="pub-h1 text-[clamp(2.4rem,6vw,4.2rem)]">Policy not found</h1>
          <p className="pub-body mt-5">
            The page you requested does not exist. Visit the{' '}
            <Link to="/privacy-policy" className="pub-link">
              privacy policy
            </Link>{' '}
            or contact our team.
          </p>
        </div>
      </section>
    );
  }

  return (
    <>
      <TrustCentreHero doc={doc} docs={LEGAL_DOCS} />


      <section className="pub-section-tight">
        <div className="pub-container pub-legal-layout">
          <aside className="pub-legal-nav">
            <p className="pub-footer-heading">On this page</p>
            <nav aria-label="Policy sections">
              {doc.sections.map((section) => (
                <a key={section.heading} href={`#${sectionId(section.heading)}`}>
                  {section.heading.replace(/^\d+\.\s*/, '')}
                </a>
              ))}
            </nav>

            <div className="pub-card mt-6 p-5">
              <p className="text-sm font-extrabold">Need a clarification?</p>
              <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">
                Our team can walk you through any policy before you book.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-ghost pub-btn-sm mt-4 w-full">
                Contact us
                <PubIcon name="arrow" size={15} />
              </Link>
            </div>

            <div className="mt-6">
              <p className="pub-footer-heading">Other policies</p>
              {LEGAL_DOCS.filter((item) => item.slug !== doc.slug).map((item) => (
                <Link key={item.slug} to={`/${item.slug}`} className="pub-footer-link">
                  {item.title}
                </Link>
              ))}
            </div>
          </aside>

          <div className="min-w-0">
            {doc.sections.map((section, index) => (
              <Reveal key={section.heading} delay={index * 0.02}>
                <article id={sectionId(section.heading)} className="pub-legal-section scroll-mt-28">
                  <h2>{section.heading}</h2>
                  {section.paragraphs?.map((paragraph) => (
                    <p key={paragraph}>{paragraph}</p>
                  ))}
                  {section.bullets && (
                    <ul>
                      {section.bullets.map((bullet) => (
                        <li key={bullet}>{bullet}</li>
                      ))}
                    </ul>
                  )}
                </article>
              </Reveal>
            ))}
          </div>
        </div>
      </section>
    </>
  );
}
