import { useState } from 'react';
import { Button } from './Button';
import { Icon } from './Icon';
import { useToast } from '@/shared/components/feedback/Toast';
import { readSession } from '@/lib/api-client';

export interface UploadedFile {
  fileRef: string;
  url: string;
  mime: string;
  size: number;
  originalName: string;
}

/** Single-file uploader to POST /uploads (form field: file). PDF/JPG/PNG/WebP, max 10 MB. */
export function FileUpload({
  onUploaded,
  label = 'Attachment (PDF, JPG, PNG, WebP · max 10 MB)',
}: {
  onUploaded: (file: UploadedFile) => void;
  label?: string;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const [drag, setDrag] = useState(false);

  const upload = async (file: File) => {
    if (file.size > 10 * 1024 * 1024) {
      toast('File exceeds 10 MB', 'danger');
      return;
    }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast('Only PDF, JPG, PNG or WebP', 'danger');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const token = readSession().accessToken;
      const base = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
      const res = await fetch(`${base}/uploads`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as UploadedFile;
      onUploaded(data);
      toast('File uploaded', 'ok');
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Upload failed', 'danger');
    } finally {
      setUploading(false);
    }
  };

  return (
    <div
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        const f = e.dataTransfer.files[0];
        if (f) void upload(f);
      }}
      className={
        drag
          ? 'flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-brand-500 bg-brand-50 px-6 py-6 text-center'
          : 'flex flex-col items-center gap-2 rounded-lg border-2 border-dashed border-line bg-[#f7f9f8] px-6 py-6 text-center hover:border-brand-500 hover:bg-brand-50'
      }
    >
      <span className="flex h-10 w-10 items-center justify-center rounded-full bg-brand-600 text-white">
        <Icon name="upload" />
      </span>
      <span className="text-sm font-medium text-ink">{uploading ? 'Uploading…' : label}</span>
      <span className="text-xs text-ink-mute">Drop a file here or</span>
      <label className="cursor-pointer">
        <span className="rounded-md border border-line bg-surface px-3 py-1.5 text-sm font-medium hover:border-brand-500">Browse files</span>
        <input
          type="file"
          accept=".pdf,.jpg,.jpeg,.png,.webp"
          disabled={uploading}
          className="sr-only"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
            e.target.value = '';
          }}
        />
      </label>
    </div>
  );
}

/** Inline variant for compact forms. */
export function SimpleFileUpload({
  onUploaded,
  label = 'Choose a file',
}: {
  onUploaded: (file: UploadedFile) => void;
  label?: string;
}) {
  const toast = useToast();
  const [uploading, setUploading] = useState(false);
  const upload = async (file: File) => {
    // Phase 5 harden: same 10MB + type allowlist as FileUpload.
    if (file.size > 10 * 1024 * 1024) {
      toast('File exceeds 10 MB', 'danger');
      return;
    }
    if (!['application/pdf', 'image/jpeg', 'image/png', 'image/webp'].includes(file.type)) {
      toast('Only PDF, JPG, PNG or WebP', 'danger');
      return;
    }
    setUploading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const token = readSession().accessToken;
      const base = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
      const res = await fetch(`${base}/uploads`, {
        method: 'POST',
        headers: token ? { Authorization: `Bearer ${token}` } : {},
        body: form,
      });
      if (!res.ok) throw new Error(await res.text());
      const data = (await res.json()) as UploadedFile;
      onUploaded(data);
      toast('File uploaded', 'ok');
    } catch (err: unknown) {
      toast(err instanceof Error ? err.message : 'Upload failed', 'danger');
    } finally {
      setUploading(false);
    }
  };
  return (
    <label className="flex cursor-pointer flex-col gap-2">
      <span className="text-sm font-medium text-ink">{label}</span>
      <input
        type="file"
        accept=".pdf,.jpg,.jpeg,.png,.webp"
        disabled={uploading}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void upload(f);
          e.target.value = '';
        }}
        className="block w-full text-sm file:mr-3 file:rounded-md file:border file:border-line file:bg-surface file:px-3 file:py-2 file:text-sm file:font-medium hover:file:border-brand-500 disabled:opacity-50"
      />
      {uploading && <span className="text-xs text-ink-mute">Uploading…</span>}
      <span className="text-xs text-ink-mute">PDF, JPG, PNG or WebP · max 10 MB</span>
    </label>
  );
}
