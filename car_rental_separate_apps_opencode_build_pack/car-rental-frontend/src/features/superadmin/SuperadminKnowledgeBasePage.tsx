import { useEffect, useState } from 'react';
import { PageHeader } from '@/shared/components/layout/PageHeader';
import { Card, CardTitle } from '@/shared/components/ui/Card';
import { Button } from '@/shared/components/ui/Button';
import { Input } from '@/shared/components/ui/Input';
import { Textarea } from '@/shared/components/ui/Textarea';
import { useToast } from '@/shared/components/feedback/Toast';
import { api } from '@/lib/api-client';

export function SuperadminKnowledgeBasePage() {
  const toast = useToast();
  const [articles, setArticles] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [form, setForm] = useState({
    title: '',
    slug: '',
    category: 'General',
    tags: '',
    body: '',
    published: true,
  });

  const load = async () => {
    setLoading(true);
    try {
      setArticles((await api<any[]>('/superadmin/knowledge-base')) ?? []);
    } catch (err: any) {
      toast(err?.message || 'Failed to load knowledge base', 'danger');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  const save = async () => {
    if (!form.title.trim() || !form.body.trim()) {
      toast('Title and body are required', 'danger');
      return;
    }
    setBusy(true);
    try {
      await api('/superadmin/knowledge-base', {
        method: 'POST',
        body: {
          ...form,
          tags: form.tags.split(',').map((t) => t.trim()).filter(Boolean),
        },
      });
      toast('Knowledge article saved', 'ok');
      setForm({ title: '', slug: '', category: 'General', tags: '', body: '', published: true });
      await load();
    } catch (err: any) {
      toast(err?.message || 'Failed to save article', 'danger');
    } finally {
      setBusy(false);
    }
  };

  const edit = (article: any) => {
    setForm({
      title: article.title || '',
      slug: article.slug || '',
      category: article.category || 'General',
      tags: (article.tags || []).join(', '),
      body: article.body || '',
      published: Boolean(article.published),
    });
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  return (
    <div className="space-y-6 max-w-7xl mx-auto p-6">
      <PageHeader
        title="Support Knowledge Base"
        description="Publish reusable answers for tenants and support engineers. Articles can be drafted first and published when approved."
      />

      <div className="grid gap-4 xl:grid-cols-2">
        <Card>
          <CardTitle>Create or update article</CardTitle>
          <div className="mt-3 space-y-2">
            <Input
              placeholder="Article title"
              value={form.title}
              onChange={(e) => setForm({ ...form, title: e.target.value })}
            />
            <Input
              placeholder="Slug (optional)"
              value={form.slug}
              onChange={(e) => setForm({ ...form, slug: e.target.value })}
            />
            <Input
              placeholder="Category"
              value={form.category}
              onChange={(e) => setForm({ ...form, category: e.target.value })}
            />
            <Input
              placeholder="Tags, comma separated"
              value={form.tags}
              onChange={(e) => setForm({ ...form, tags: e.target.value })}
            />
            <Textarea
              rows={8}
              placeholder="Article body"
              value={form.body}
              onChange={(e) => setForm({ ...form, body: e.target.value })}
            />
            <label className="flex items-center gap-2 text-xs font-semibold text-ink-soft">
              <input
                type="checkbox"
                checked={form.published}
                onChange={(e) => setForm({ ...form, published: e.target.checked })}
              />
              Published
            </label>
            <Button onClick={() => void save()} loading={busy}>
              Save article
            </Button>
          </div>
        </Card>

        <Card>
          <CardTitle>Articles ({articles.length})</CardTitle>
          {loading ? (
            <p className="mt-3 text-sm text-ink-mute">Loading articles...</p>
          ) : (
            <ul className="mt-3 space-y-2">
              {articles.map((article) => (
                <li key={article._id || article.slug} className="rounded-lg border border-line p-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <div className="text-sm font-semibold text-ink">{article.title}</div>
                      <div className="text-[10px] text-ink-mute">
                        {article.category} · {article.published ? 'Published' : 'Draft'} · {article.views || 0} views
                      </div>
                    </div>
                    <Button size="sm" variant="secondary" onClick={() => edit(article)}>
                      Edit
                    </Button>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs text-ink-soft">{article.body}</p>
                </li>
              ))}
              {articles.length === 0 && <li className="text-sm text-ink-mute">No articles yet.</li>}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
