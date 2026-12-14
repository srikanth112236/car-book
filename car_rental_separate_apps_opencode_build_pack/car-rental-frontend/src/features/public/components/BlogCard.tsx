import { Link } from 'react-router-dom';
import type { BlogPost } from '@/features/content/types';
import { PubIcon } from './primitives';

export function formatPostDate(value?: string) {
  if (!value) return 'Recently published';
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function BlogCard({ post, featured = false }: { post: BlogPost; featured?: boolean }) {
  return (
    <Link to={`/blog/${post.slug}`} className={`pub-blog-card ${featured ? 'pub-blog-card-featured' : ''}`}>
      <div className="pub-blog-media">
        {post.coverImage ? (
          <img src={post.coverImage} alt={post.title} loading="lazy" />
        ) : (
          <div className="pub-blog-placeholder">
            <PubIcon name="spark" size={28} />
          </div>
        )}
        {post.category && <span className="pub-blog-category">{post.category}</span>}
      </div>
      <div className="pub-blog-body">
        <p className="pub-blog-meta">
          {formatPostDate(post.publishedAt)} · {post.readMinutes ?? 4} min read
        </p>
        <h3>{post.title}</h3>
        {post.excerpt && <p className="pub-blog-excerpt">{post.excerpt}</p>}
        <span className="pub-blog-link">
          Read the article
          <PubIcon name="arrow" size={15} />
        </span>
      </div>
    </Link>
  );
}
