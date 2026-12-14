import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { publicApi } from '../api/publicApi';
import { PubIcon, Reveal, SectionHeading, Stagger, StaggerItem } from '../components/primitives';
import { JournalShelfHero } from '../components/UniqueHeroes';
import { BlogCard } from '../components/BlogCard';
import {
  ComparisonTable,
  FaqSection,
  ImageTextSection,
  JourneySteps,
  LeadCtaSection,
  OutcomeGrid,
  PhotoGallery,
  ValueGrid,
} from '../components/PublicSections';

export function BlogPage() {
  const [category, setCategory] = useState('All');
  const [search, setSearch] = useState('');

  const { data, isLoading, isError } = useQuery({
    queryKey: ['public-blogs'],
    queryFn: () => publicApi.listBlogs({ limit: 50 }),
  });

  const posts = data?.data ?? [];

  const categories = useMemo(
    () => ['All', ...Array.from(new Set(posts.map((post) => post.category).filter(Boolean)))] as string[],
    [posts],
  );

  const filtered = useMemo(() => {
    const term = search.trim().toLowerCase();
    return posts.filter((post) => {
      const categoryOk = category === 'All' || post.category === category;
      const searchOk =
        !term ||
        post.title.toLowerCase().includes(term) ||
        (post.excerpt ?? '').toLowerCase().includes(term) ||
        (post.tags ?? []).some((tag) => tag.toLowerCase().includes(term));
      return categoryOk && searchOk;
    });
  }, [posts, category, search]);

  const featured = filtered.find((post) => post.featured) ?? filtered[0];

  return (
    <>
      <JournalShelfHero posts={posts} />


      <section className="pub-section-tight" id="latest">
        <div className="pub-container">
          {isLoading && (
            <div className="grid gap-5 md:grid-cols-3">
              {[0, 1, 2].map((item) => (
                <div key={item} className="pub-blog-skeleton" />
              ))}
            </div>
          )}

          {isError && (
            <div className="pub-empty">
              <p className="text-lg font-extrabold">The journal is taking a short break.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                We could not load the articles. Please try again in a moment.
              </p>
            </div>
          )}

          {!isLoading && !isError && filtered.length === 0 && (
            <div className="pub-empty">
              <p className="text-lg font-extrabold">No articles match that search.</p>
              <p className="mt-2 text-sm text-[var(--pub-ink-soft)]">
                Try another category, or ask our team directly.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-primary mt-6">
                Ask the team
                <PubIcon name="arrow" size={16} />
              </Link>
            </div>
          )}

          {!isLoading && !isError && featured && (
            <Reveal>
              <BlogCard post={featured} featured />
            </Reveal>
          )}

          {!isLoading && !isError && filtered.length > 1 && (
            <Stagger className="mt-6 grid gap-5 md:grid-cols-2 lg:grid-cols-3">
              {filtered
                .filter((post) => post._id !== featured?._id)
                .map((post) => (
                  <StaggerItem key={post._id}>
                    <BlogCard post={post} />
                  </StaggerItem>
                ))}
            </Stagger>
          )}
        </div>
      </section>

      <ImageTextSection
        eyebrow="Why we write"
        title={
          <>
            Fewer opinions,
            <br />
            <span className="pub-teal">more useful notes.</span>
          </>
        }
        body="The internet has enough generic travel content. We write about the decisions that actually affect a rental: which car fits, what to check before a long drive and how to spot a fleet problem before it becomes a breakdown."
        points={[
          'Written by the team doing the work',
          'Practical checklists, not vague advice',
          'Updated when the operating reality changes',
          'No sponsored fluff',
        ]}
        image="https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1100&q=85"
        imageAlt="The WheelHouse team working on the fleet"
        badge="From the operating floor"
        ctaTo="/about"
        ctaLabel="Meet the team"
      />

      <ImageTextSection
        reverse
        eyebrow="The platform behind the notes"
        title={
          <>
            We use the
            <br />
            <span className="pub-teal">same console we write about.</span>
          </>
        }
        body="The fleet, booking and finance notes are not theoretical. They come from the operating system that runs our own vehicles, handovers and expenses."
        points={[
          'Live vehicle status and utilisation',
          'Digital handover checklists',
          'Per-vehicle revenue and expenses',
          'Role-based branch access',
        ]}
        image="https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1100&q=85"
        imageAlt="A fleet operations dashboard"
        badge="The WheelHouse platform"
        ctaTo="/saas"
        ctaLabel="Explore the platform"
      />

      <OutcomeGrid
        eyebrow="What you will find"
        title={
          <>
            Three kinds of
            <br />
            <span className="pub-teal">useful reading.</span>
          </>
        }
        body="Every article is tagged so you can get to the part you need."
        items={[
          {
            image:
              'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1000&q=80',
            alt: 'A car on a road trip',
            title: 'Guides',
            body: 'Choosing a car, planning a long drive, documents and the small things that make a trip easier.',
            to: '/blog?category=Guides',
            cta: 'Read guides',
          },
          {
            image:
              'https://images.unsplash.com/photo-1551288049-bebda4e38f71?auto=format&fit=crop&w=1000&q=80',
            alt: 'A fleet analytics dashboard',
            title: 'Platform',
            body: 'How the WheelHouse console manages vehicles, bookings, finance and the operating loop.',
            to: '/blog?category=Platform',
            cta: 'Read platform notes',
          },
          {
            image:
              'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=1000&q=80',
            alt: 'A car in a workshop',
            title: 'Fleet',
            body: 'Maintenance, inspections, documents and the details behind a reliable fleet.',
            to: '/blog?category=Fleet',
            cta: 'Read fleet notes',
          },
        ]}
      />

      <ValueGrid
        eyebrow="Editorial standards"
        title={
          <>
            What we will
            <br />
            <span className="pub-gold">not do.</span>
          </>
        }
        body="A short set of rules for the journal."
        values={[
          { icon: 'shield', title: 'No fake reviews', body: 'We do not invent customer quotes or star ratings to sell a booking.' },
          { icon: 'gauge', title: 'No mystery claims', body: 'If we cite an operating number, it comes from the business, not a mood board.' },
          { icon: 'users', title: 'Written by operators', body: 'The people doing handovers, inspections and support write the useful parts.' },
          { icon: 'refresh', title: 'Updated, not abandoned', body: 'Old advice gets corrected when the fleet or policy changes.' },
          { icon: 'phone', title: 'Questions welcome', body: 'If a topic is missing, ask. We would rather answer a real question.' },
          { icon: 'spark', title: 'No sponsored fluff', body: 'No paid listicles disguised as advice.' },
        ]}
      />

      <JourneySteps
        eyebrow="How an article happens"
        title={
          <>
            From question
            <br />
            <span className="pub-teal">to published note.</span>
          </>
        }
        body="A simple editorial loop, grounded in what the team actually sees."
        steps={[
          { step: '01', icon: 'phone', title: 'Start with a question', body: 'A customer asks it, or the operations team sees it repeatedly.' },
          { step: '02', icon: 'car', title: 'Check the reality', body: 'Verify the answer against the fleet, policy and current process.' },
          { step: '03', icon: 'spark', title: 'Write the useful version', body: 'Short, specific and free of filler. Include the checklist if there is one.' },
          { step: '04', icon: 'refresh', title: 'Keep it current', body: 'Update the article when the policy, fleet or advice changes.' },
        ]}
      />

      <ComparisonTable
        eyebrow="Article types"
        title={
          <>
            Read the
            <br />
            <span className="pub-gold">right format.</span>
          </>
        }
        body="A quick guide to what each tag means."
        columns={['Type', 'What it covers', 'Best for']}
        rows={[
          ['Guide', 'Planning, choosing and using a rental', 'Customers before a trip'],
          ['Platform', 'Fleet software and operating workflow', 'Rental operators evaluating the console'],
          ['Fleet', 'Maintenance, inspections and documents', 'Teams running vehicles'],
        ]}
      />

      <PhotoGallery
        eyebrow="From the road"
        title={
          <>
            The places
            <br />
            <span className="pub-teal">we write about.</span>
          </>
        }
        body="City runs, long weekends and the occasional workshop visit."
        images={[
          {
            src: 'https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=85',
            alt: 'A car on an open road',
            caption: 'Long weekends',
          },
          {
            src: 'https://images.unsplash.com/photo-1449965408869-eaa3f722e40d?auto=format&fit=crop&w=900&q=80',
            alt: 'A city street drive',
            caption: 'City driving',
          },
          {
            src: 'https://images.unsplash.com/photo-1580273916550-e323be2ae537?auto=format&fit=crop&w=900&q=80',
            alt: 'An electric car charging',
            caption: 'Electric fleet',
          },
          {
            src: 'https://images.unsplash.com/photo-1486262715619-67b85e0b08d3?auto=format&fit=crop&w=900&q=80',
            alt: 'A workshop inspection',
            caption: 'Workshop notes',
          },
        ]}
      />

      <FaqSection
        eyebrow="About the journal"
        title={
          <>
            A few notes
            <br />
            <span className="pub-teal">on the notes.</span>
          </>
        }
        body="Who writes, how often and how to suggest a topic."
        faqs={[
          {
            q: 'Who writes the articles?',
            a: 'The WheelHouse operations, product and customer teams. The person closest to the work writes the first draft.',
          },
          {
            q: 'How often is the journal updated?',
            a: 'New notes are published when there is something useful to say, not on a fixed content calendar. Existing articles are updated when the process changes.',
          },
          {
            q: 'Can I suggest a topic?',
            a: 'Yes. Send it through the contact form and the team will consider it. Customer questions are the best source of topics.',
          },
          {
            q: 'Are there sponsored posts?',
            a: 'No. The journal is not a paid placement channel. If that changes, the disclosure will be explicit.',
          },
        ]}
      />

      <LeadCtaSection
        eyebrow="A question worth answering"
        title={
          <>
            We write about
            <br />
            <span className="pub-gradient-text">what we know.</span>
          </>
        }
        body="If there is a topic you want covered, tell us. We would rather answer a real question than publish filler."
        points={[
          'Suggest a topic or ask a direct question',
          'A real advisor replies, not an autoresponder',
          'No obligation and no marketing sequence',
        ]}
        source="blog-final-cta"
        formTitle="Suggest a topic"
        formSubtitle="Tell us what you want to read or ask."
      />
    </>
  );
}
