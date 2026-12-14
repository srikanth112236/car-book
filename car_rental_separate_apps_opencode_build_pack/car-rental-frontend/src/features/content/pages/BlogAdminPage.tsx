import { useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { Badge } from '@/shared/components/ui/Badge';
import { useToast } from '@/shared/components/feedback/Toast';
import { adminContentApi } from '../api/content.api';
import type { BlogPost } from '../types';
import { MarkdownView } from '../components/MarkdownView';

interface BlogForm {
  title: string;
  slug: string;
  excerpt: string;
  content: string;
  coverImage: string;
  category: string;
  tags: string;
  author: string;
  status: 'draft' | 'published';
  featured: boolean;
  publishedAt: string;
  seoTitle: string;
  seoDescription: string;
}

const EMPTY: BlogForm = {
  title: '',
  slug: '',
  excerpt: '',
  content: '',
  coverImage: '',
  category: '',
  tags: '',
  author: 'WheelHouse Mobility',
  status: 'draft',
  featured: false,
  publishedAt: '',
  seoTitle: '',
  seoDescription: '',
};

function toForm(post?: BlogPost | null): BlogForm {
  if (!post) return EMPTY;
  return {
    title: post.title ?? '',
    slug: post.slug ?? '',
    excerpt: post.excerpt ?? '',
    content: post.content ?? '',
    coverImage: post.coverImage ?? '',
    category: post.category ?? '',
    tags: (post.tags ?? []).join(', '),
    author: post.author ?? '',
    status: post.status ?? 'draft',
    featured: Boolean(post.featured),
    publishedAt: post.publishedAt ? post.publishedAt.slice(0, 16) : '',
    seoTitle: post.seoTitle ?? '',
    seoDescription: post.seoDescription ?? '',
  };
}

function payload(form: BlogForm) {
  return {
    title: form.title.trim(),
    ...(form.slug.trim() ? { slug: form.slug.trim() } : {}),
    excerpt: form.excerpt.trim() || undefined,
    content: form.content,
    coverImage: form.coverImage.trim() || undefined,
    category: form.category.trim() || undefined,
    tags: form.tags
      .split(',')
      .map((tag) => tag.trim())
      .filter(Boolean),
    author: form.author.trim() || undefined,
    status: form.status,
    featured: form.featured,
    ...(form.publishedAt ? { publishedAt: new Date(form.publishedAt).toISOString() } : {}),
    seoTitle: form.seoTitle.trim() || undefined,
    seoDescription: form.seoDescription.trim() || undefined,
  };
}

function formatDate(value?: string) {
  if (!value) return '—';
  return new Date(value).toLocaleDateString('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

export function BlogAdminPage() {
  const toast = useToast();
  const qc = useQueryClient();
  const [status, setStatus] = useState('all');
  const [search, setSearch] = useState('');
  const [editing, setEditing] = useState<BlogPost | null | undefined>(undefined);

  const { data, isLoading } = useQuery({
    queryKey: ['admin-content', 'blogs', status, search],
    queryFn: () => adminContentApi.listBlogs({ status, q: search, limit: 100 }),
  });

  const posts = data?.data ?? [];

  const invalidate = () => qc.invalidateQueries({ queryKey: ['admin-content', 'blogs'] });

  const save = useMutation({
    mutationFn: (input: { id?: string; values: BlogForm }) =>
      input.id
        ? adminContentApi.updateBlog(input.id, payload(input.values))
        : adminContentApi.createBlog(payload(input.values)),
    onSuccess: async () => {
      toast('Blog post saved', 'ok');
      await invalidate();
      setEditing(undefined);
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not save the blog post', 'danger'),
  });

  const publish = useMutation({
    mutationFn: (id: string) => adminContentApi.publishBlog(id),
    onSuccess: async () => {
      toast('Blog post published', 'ok');
      await invalidate();
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not publish the post', 'danger'),
  });

  const remove = useMutation({
    mutationFn: (id: string) => adminContentApi.deleteBlog(id),
    onSuccess: async () => {
      toast('Blog post deleted', 'ok');
      await invalidate();
    },
    onError: (error: unknown) =>
      toast(error instanceof Error ? error.message : 'Could not delete the post', 'danger'),
  });

  const categories = useMemo(
    () => Array.from(new Set(posts.map((post) => post.category).filter(Boolean))) as string[],
    [posts],
  );

  return (
    <div className="space-y-5">
      <PageHeader
        title="Website · Blog posts"
        description="Write and publish articles for the public website. New and updated posts appear at /blog automatically."
        actions={
          <Button onClick={() => setEditing(null)}>
            + New post
          </Button>
        }
      />

      <Card className="p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex flex-wrap gap-2">
            {['all', 'published', 'draft'].map((item) => (
              <button
                key={item}
                type="button"
                onClick={() => setStatus(item)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold capitalize transition ${
                  status === item
                    ? 'bg-slate-900 text-white'
                    : 'border border-slate-200 bg-white text-slate-600 hover:border-slate-300'
                }`}
              >
                {item}
              </button>
            ))}
            {categories.slice(0, 4).map((category) => (
              <span key={category} className="rounded-full bg-slate-100 px-3 py-1.5 text-xs font-semibold text-slate-500">
                {category}
              </span>
            ))}
          </div>
          <div className="w-full sm:max-w-xs">
            <Input
              placeholder="Search title, category or tag"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
            />
          </div>
        </div>
      </Card>

      <Card className="overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="bg-slate-50 text-[10px] font-bold uppercase tracking-wider text-slate-500">
              <tr>
                <th className="px-4 py-3">Article</th>
                <th className="px-4 py-3">Category</th>
                <th className="px-4 py-3">Status</th>
                <th className="px-4 py-3">Published</th>
                <th className="px-4 py-3">Updated</th>
                <th className="px-4 py-3 text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {isLoading && (
                <tr>
                  <td colSpan={6} className="px-4 py-10 text-center text-slate-500">
                    Loading blog posts…
                  </td>
                </tr>
              )}
              {!isLoading && posts.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-slate-500">
                    No posts yet. Create your first article to populate the public blog.
                  </td>
                </tr>
              )}
              {posts.map((post) => (
                <tr key={post._id} className="align-top hover:bg-slate-50/70">
                  <td className="px-4 py-4">
                    <div className="flex items-start gap-3">
                      {post.coverImage ? (
                        <img
                          src={post.coverImage}
                          alt=""
                          className="h-12 w-16 shrink-0 rounded-lg object-cover"
                          loading="lazy"
                        />
                      ) : (
                        <div className="grid h-12 w-16 shrink-0 place-items-center rounded-lg bg-slate-100 text-xs text-slate-400">
                          No image
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="font-semibold text-slate-900">{post.title}</p>
                        <p className="mt-0.5 truncate text-xs text-slate-500">/blog/{post.slug}</p>
                        {post.featured && (
                          <span className="mt-1 inline-block rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                            Featured
                          </span>
                        )}
                      </div>
                    </div>
                  </td>
                  <td className="px-4 py-4 text-slate-600">{post.category || '—'}</td>
                  <td className="px-4 py-4">
                    <Badge tone={post.status === 'published' ? 'ok' : 'warn'}>{post.status}</Badge>
                  </td>
                  <td className="px-4 py-4 text-xs text-slate-500">{formatDate(post.publishedAt)}</td>
                  <td className="px-4 py-4 text-xs text-slate-500">{formatDate(post.updatedAt)}</td>
                  <td className="px-4 py-4">
                    <div className="flex flex-wrap justify-end gap-1.5">
                      <Button size="sm" variant="secondary" onClick={() => setEditing(post)}>
                        Edit
                      </Button>
                      {post.status !== 'published' && (
                        <Button
                          size="sm"
                          variant="ghost"
                          loading={publish.isPending}
                          onClick={() => publish.mutate(post._id)}
                        >
                          Publish
                        </Button>
                      )}
                      <Button
                        size="sm"
                        variant="ghost"
                        className="text-danger"
                        onClick={() => {
                          if (window.confirm(`Delete “${post.title}”?`)) remove.mutate(post._id);
                        }}
                      >
                        Delete
                      </Button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>

      {editing !== undefined && (
        <BlogEditor
          key={editing?._id ?? 'new'}
          post={editing}
          saving={save.isPending}
          onClose={() => setEditing(undefined)}
          onSave={(values) => save.mutate({ id: editing?._id, values })}
        />
      )}
    </div>
  );
}

function BlogEditor({
  post,
  saving,
  onClose,
  onSave,
}: {
  post: BlogPost | null;
  saving: boolean;
  onClose: () => void;
  onSave: (values: BlogForm) => void;
}) {
  const [form, setForm] = useState<BlogForm>(() => toForm(post));
  const [tab, setTab] = useState<'write' | 'preview'>('write');

  const set = <K extends keyof BlogForm>(key: K, value: BlogForm[K]) =>
    setForm((prev) => ({ ...prev, [key]: value }));

  return (
    <div className="fixed inset-0 z-[100] overflow-y-auto bg-slate-900/55 p-3 backdrop-blur-sm sm:p-6">
      <div className="mx-auto max-w-5xl rounded-2xl bg-white shadow-2xl">
        <div className="sticky top-0 z-10 flex flex-wrap items-center justify-between gap-3 rounded-t-2xl border-b border-slate-200 bg-white/95 px-5 py-4 backdrop-blur">
          <div>
            <p className="text-[10px] font-bold uppercase tracking-[0.16em] text-slate-400">
              {post ? 'Edit article' : 'New article'}
            </p>
            <h2 className="text-lg font-bold text-slate-900">
              {form.title || 'Untitled blog post'}
            </h2>
          </div>
          <div className="flex items-center gap-2">
            <Button variant="ghost" onClick={onClose}>
              Cancel
            </Button>
            <Button
              loading={saving}
              disabled={!form.title.trim() || !form.content.trim()}
              onClick={() => onSave(form)}
            >
              Save post
            </Button>
          </div>
        </div>

        <div className="grid gap-5 p-5 lg:grid-cols-[1.35fr_0.65fr]">
          <div className="space-y-4">
            <label className="block">
              <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">
                Title *
              </span>
              <Input
                value={form.title}
                onChange={(event) => set('title', event.target.value)}
                placeholder="A practical guide to long-distance rentals"
              />
            </label>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">
                  Slug
                </span>
                <Input
                  value={form.slug}
                  onChange={(event) => set('slug', event.target.value)}
                  placeholder="auto-generated from title"
                />
              </label>
              <label className="block">
                <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">
                  Category
                </span>
                <Input
                  value={form.category}
                  onChange={(event) => set('category', event.target.value)}
                  placeholder="Guides, Platform, Fleet"
                />
              </label>
            </div>

            <label className="block">
              <span className="mb-1.5 block text-xs font-bold uppercase tracking-wider text-slate-500">
                Excerpt
              </span>
              <Textarea
                rows={2}
                value={form.excerpt}
                onChange={(event) => set('excerpt', event.target.value)}
                placeholder="One or two sentences shown on the blog listing."
              />
            </label>

            <div>
              <div className="mb-2 flex items-center justify-between">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500">
                  Content (Markdown) *
                </span>
                <div className="flex rounded-lg border border-slate-200 p-0.5">
                  {(['write', 'preview'] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setTab(item)}
                      className={`rounded-md px-3 py-1 text-xs font-bold capitalize ${
                        tab === item ? 'bg-slate-900 text-white' : 'text-slate-500'
                      }`}
                    >
                      {item}
                    </button>
                  ))}
                </div>
              </div>
              {tab === 'write' ? (
                <Textarea
                  rows={18}
                  value={form.content}
                  onChange={(event) => set('content', event.target.value)}
                  placeholder={'## Heading\n\nWrite the article with Markdown. Lists, links, quotes and images are supported.'}
                  className="font-mono text-xs"
                />
              ) : (
                <div className="max-h-[460px] overflow-y-auto rounded-xl border border-slate-200 bg-slate-50 p-5">
                  <MarkdownView content={form.content} />
                </div>
              )}
            </div>
          </div>

          <div className="space-y-4">
            <div className="rounded-xl border border-slate-200 bg-slate-50 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Publishing</p>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Status</span>
                <select
                  value={form.status}
                  onChange={(event) => set('status', event.target.value as BlogForm['status'])}
                  className="h-11 w-full rounded-xl border border-slate-300 bg-white px-3 text-sm"
                >
                  <option value="draft">Draft</option>
                  <option value="published">Published</option>
                </select>
              </label>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  Publish date & time
                </span>
                <Input
                  type="datetime-local"
                  value={form.publishedAt}
                  onChange={(event) => set('publishedAt', event.target.value)}
                />
              </label>
              <label className="mt-4 flex items-center gap-2 text-sm font-semibold text-slate-700">
                <input
                  type="checkbox"
                  checked={form.featured}
                  onChange={(event) => set('featured', event.target.checked)}
                />
                Feature on the blog and homepage
              </label>
            </div>

            <div className="rounded-xl border border-slate-200 p-4">
              <p className="text-xs font-bold uppercase tracking-wider text-slate-500">Media & meta</p>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Cover image URL</span>
                <Input
                  value={form.coverImage}
                  onChange={(event) => set('coverImage', event.target.value)}
                  placeholder="https://…"
                />
              </label>
              {form.coverImage && (
                <img
                  src={form.coverImage}
                  alt=""
                  className="mt-3 h-28 w-full rounded-lg object-cover"
                  loading="lazy"
                />
              )}
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Tags</span>
                <Input
                  value={form.tags}
                  onChange={(event) => set('tags', event.target.value)}
                  placeholder="road trip, SUVs, planning"
                />
              </label>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">Author</span>
                <Input
                  value={form.author}
                  onChange={(event) => set('author', event.target.value)}
                />
              </label>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  SEO title
                </span>
                <Input
                  value={form.seoTitle}
                  onChange={(event) => set('seoTitle', event.target.value)}
                  placeholder="Defaults to the article title"
                />
              </label>
              <label className="mt-3 block">
                <span className="mb-1.5 block text-xs font-semibold text-slate-600">
                  SEO description
                </span>
                <Textarea
                  rows={3}
                  value={form.seoDescription}
                  onChange={(event) => set('seoDescription', event.target.value)}
                  placeholder="Defaults to the excerpt"
                />
              </label>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
