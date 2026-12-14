import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { publicApi } from '../api/publicApi';
import { MarkdownView } from '@/features/content/components/MarkdownView';
import { PubIcon, Reveal } from '../components/primitives';
import { BlogCard, formatPostDate } from '../components/BlogCard';
import { LeadCtaSection, TrustStrip } from '../components/PublicSections';

export function BlogPostPage() {
  const { slug = '' } = useParams();
  const [copied, setCopied] = useState(false);

  const { data, isLoading, isError } = useQuery({
    queryKey: ['public-blog', slug],
    queryFn: () => publicApi.getBlog(slug),
    enabled: Boolean(slug),
  });

  const { data: relatedData } = useQuery({
    queryKey: ['public-blogs', 'related'],
    queryFn: () => publicApi.listBlogs({ limit: 4 }),
  });

  const post = data?.data;
  const related = (relatedData?.data ?? []).filter((item) => item._id !== post?._id).slice(0, 3);

  useEffect(() => {
    if (!post) return;
    const timer = window.setTimeout(() => {
      document.title = `${post.seoTitle || post.title} | WheelHouse Mobility`;
      const description = document.querySelector('meta[name="description"]');
      if (description) {
        description.setAttribute('content', post.seoDescription || post.excerpt || '');
      }
    }, 0);
    return () => window.clearTimeout(timer);
  }, [post]);

  if (isLoading) {
    return (
      <section className="pub-section">
        <div className="pub-container">
          <div className="pub-blog-skeleton h-72" />
          <div className="pub-blog-skeleton mt-6 h-96" />
        </div>
      </section>
    );
  }

  if (isError || !post) {
    return (
      <section className="pub-page-hero">
        <div className="pub-container relative z-10 max-w-3xl">
          <p className="pub-eyebrow">404</p>
          <h1 className="pub-h1 text-[clamp(2.4rem,6vw,4.2rem)]">Article not found.</h1>
          <p className="pub-body mt-5">
            The article may have been moved or unpublished. Browse the journal for the latest guides.
          </p>
          <Link to="/blog" className="pub-btn pub-btn-primary mt-7">
            Back to the journal
            <PubIcon name="arrow" size={16} />
          </Link>
        </div>
      </section>
    );
  }

  return (
    <>
      <section className="pub-page-hero pub-article-hero">
        <div className="pub-container relative z-10">
          <div className="pub-crumbs">
            <Link to="/">Home</Link>
            <span>/</span>
            <Link to="/blog">Journal</Link>
            <span>/</span>
            <span className="text-[var(--pub-ink)]">{post.category || 'Article'}</span>
          </div>
          <div className="max-w-4xl">
            {post.category && <p className="pub-eyebrow">{post.category}</p>}
            <h1 className="pub-h1 text-[clamp(2.2rem,4.4vw,3.8rem)]">{post.title}</h1>
            {post.excerpt && <p className="pub-body mt-6">{post.excerpt}</p>}
            <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 text-xs font-bold uppercase tracking-[0.12em] text-[var(--pub-ink-mute)]">
              <span>{formatPostDate(post.publishedAt)}</span>
              <span>{post.readMinutes ?? 4} min read</span>
              {post.author && <span>By {post.author}</span>}
            </div>
          </div>
        </div>
      </section>

      {post.coverImage && (
        <section className="pub-container">
          <Reveal>
            <div className="pub-article-cover">
              <img src={post.coverImage} alt={post.title} />
            </div>
          </Reveal>
        </section>
      )}

      <TrustStrip items={['Guides', 'Fleet notes', 'Platform', 'Road trips', 'Maintenance', 'Practical advice']} />

      <section className="pub-section-tight">
        <div className="pub-container grid gap-12 lg:grid-cols-[minmax(0,1fr)_300px] lg:items-start">
          <article className="min-w-0">
            <MarkdownView content={post.content} className="pub-prose" />
            {post.tags && post.tags.length > 0 && (
              <div className="mt-10 flex flex-wrap gap-2 border-t border-[var(--pub-line)] pt-6">
                {post.tags.map((tag) => (
                  <span key={tag} className="pub-tag">
                    #{tag}
                  </span>
                ))}
              </div>
            )}
          </article>

          <aside className="space-y-5 lg:sticky lg:top-28">
            <div className="pub-card p-5">
              <p className="text-sm font-extrabold">Planning a trip?</p>
              <p className="mt-2 text-xs leading-relaxed text-[var(--pub-ink-soft)]">
                Tell us the dates and route. We will send a fixed, itemised quote.
              </p>
              <Link to="/contact" className="pub-btn pub-btn-primary pub-btn-sm mt-4 w-full">
                Get a quote
                <PubIcon name="arrow" size={15} />
              </Link>
            </div>
            <div className="pub-card p-5">
              <p className="text-sm font-extrabold">Share this article</p>
              <button
                type="button"
                className="pub-btn pub-btn-ghost pub-btn-sm mt-4 w-full"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(window.location.href);
                    setCopied(true);
                    window.setTimeout(() => setCopied(false), 2000);
                  } catch {
                    setCopied(false);
                  }
                }}
              >
                {copied ? 'Link copied' : 'Copy link'}
                <PubIcon name={copied ? 'check' : 'spark'} size={15} />
              </button>
            </div>
            <Link to="/blog" className="pub-btn pub-btn-ghost w-full justify-start">
              <PubIcon name="arrow" size={16} className="rotate-180" />
              All articles
            </Link>
          </aside>
        </div>
      </section>

      {related.length > 0 && (
        <section className="pub-section-tight">
          <div className="pub-container">
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div>
                <p className="pub-eyebrow">Keep reading</p>
                <h2 className="pub-h2">More from the journal.</h2>
              </div>
              <Link to="/blog" className="pub-btn pub-btn-ghost pub-btn-sm">
                View all
                <PubIcon name="arrow" size={15} />
              </Link>
            </div>
            <div className="mt-8 grid gap-5 md:grid-cols-3">
              {related.map((item) => (
                <BlogCard key={item._id} post={item} />
              ))}
            </div>
          </div>
        </section>
      )}

      <LeadCtaSection
        eyebrow="Plan the next journey"
        title={
          <>
            Reading is useful.
            <br />
            <span className="pub-gradient-text">A car is better.</span>
          </>
        }
        body="Tell us the route and dates. We will send a fixed, itemised quote and recommend the right vehicle."
        points={[
          'A real advisor replies',
          'Fixed quote valid for 48 hours',
          'No obligation and no deposit to get a quote',
        ]}
        source="blog-article-cta"
        formTitle="Get a fixed quote"
        formSubtitle="One short form. A real advisor replies."
      />
    </>
  );
}

