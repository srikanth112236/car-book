import { apiUrl, readSession } from '@/lib/api-client';

/**
 * Upload a file through the authenticated multipart endpoint and return the
 * stored upload id (and URL when the server exposes one). Throws a readable
 * error on failure so callers can surface it directly.
 */
export async function uploadFile(file: File, purpose = 'marketplace'): Promise<{ id: string; url?: string }> {
  const form = new FormData();
  form.append('file', file);
  form.append('purpose', purpose);
  const session = readSession('staff');
  const res = await fetch(`${apiUrl}/uploads`, {
    method: 'POST',
    credentials: 'include',
    headers: session.accessToken ? { Authorization: `Bearer ${session.accessToken}` } : undefined,
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.message ?? 'Upload failed');
  return { id: String((data as any)?.id ?? ''), url: (data as any)?.url };
}
