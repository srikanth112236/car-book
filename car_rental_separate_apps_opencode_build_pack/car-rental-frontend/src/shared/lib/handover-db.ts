/**
 * Persistent IndexedDB Storage Helper for Handover Media & Inspection Records
 * Bypasses 5MB localStorage quota limits to guarantee persistence of 360° videos & photos.
 */

const DB_NAME = 'CarRentalHandoverDB';
const DB_VERSION = 1;
const STORE_NAME = 'handover_records';

function openDB(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof window === 'undefined' || !window.indexedDB) {
      return reject(new Error('IndexedDB not supported'));
    }
    const request = window.indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = (e) => {
      const db = (e.target as IDBOpenDBRequest).result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'key' });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

/** Purge locally cached KYC/handover evidence on logout or shared-desk handoff. */
export async function clearAllHandoverMedia(): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* no local cache */
  }
}

export async function saveHandoverMedia(key: string, data: any): Promise<boolean> {
  const active = resolveActiveScope();
  const company = active.companyId;
  const userKey = namespacedKey(key);
  const sharedBookingKey = `${company}:booking:${key}`;

  // Save only tenant-scoped keys. A global raw key would leak one tenant's or
  // customer's media into another session on a shared device.
  await saveHandoverMediaRaw(userKey, data);
  await saveHandoverMediaRaw(sharedBookingKey, data);
  return true;
}

async function saveHandoverMediaRaw(key: string, data: any): Promise<boolean> {
  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      const store = tx.objectStore(STORE_NAME);
      store.put({ key, data, updatedAt: new Date().toISOString() });
      tx.oncomplete = () => resolve(true);
      tx.onerror = () => resolve(false);
    });
  } catch (err) {
    console.warn('IndexedDB saveHandoverMedia warning:', err);
    return false;
  }
}

async function deleteHandoverMediaRaw(key: string): Promise<void> {
  try {
    const db = await openDB();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readwrite');
      tx.objectStore(STORE_NAME).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    /* no local copy */
  }
}

/** Remove a draft or offline copy for one handover without touching other bookings. */
export async function clearHandoverMedia(key: string): Promise<void> {
  const active = resolveActiveScope();
  await Promise.all([
    deleteHandoverMediaRaw(namespacedKey(key)),
    deleteHandoverMediaRaw(`${active.companyId}:booking:${key}`),
  ]);
}

export async function getHandoverMedia<T = any>(key: string): Promise<T | null> {
  const active = resolveActiveScope();
  const company = active.companyId;

  // Search only tenant-scoped keys; never fall back to a global raw key.
  const sharedKey = `${company}:booking:${key}`;
  const userKey = namespacedKey(key);

  const fromShared = await getHandoverMediaRaw<T>(sharedKey);
  if (fromShared) return fromShared;

  const fromUser = await getHandoverMediaRaw<T>(userKey);
  if (fromUser) return fromUser;

  return null;
}

/** Resolve the current tenant and user identity from active storage safely */
export function resolveActiveScope(): { companyId: string; userId: string } {
  try {
    const rawStaff = localStorage.getItem('wh-staff-user');
    if (rawStaff) {
      const u = JSON.parse(rawStaff);
      if (u?.companyId) return { companyId: u.companyId, userId: u._id || 'staff' };
    }
    const rawCust = localStorage.getItem('wh-customer-identity');
    if (rawCust) {
      const c = JSON.parse(rawCust);
      const companyId = c?.companyId || c?.user?.companyId;
      const userId = c?.customerId || c?.user?._id || c?.phone || 'customer';
      if (companyId) return { companyId, userId };
    }
  } catch {
    /* ignore */
  }
  return { companyId: 'unassigned', userId: 'anon' };
}

/** Tenant-namespaced key: `company:user:booking:key`. Strictly binds to tenant scope. */
export function namespacedKey(key: string, scope?: { companyId?: string; userId?: string; bookingId?: string }): string {
  if (key.includes(':') && key.split(':').length >= 4) return key; // already namespaced
  const active = resolveActiveScope();
  const company = scope?.companyId || active.companyId;
  const user = scope?.userId || active.userId;
  const booking = scope?.bookingId ?? 'general';
  return `${company}:${user}:${booking}:${key}`;
}

async function getHandoverMediaRaw<T = any>(key: string): Promise<T | null> {  try {
    const db = await openDB();
    return new Promise((resolve) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const store = tx.objectStore(STORE_NAME);
      const req = store.get(key);
      req.onsuccess = () => {
        resolve(req.result ? (req.result.data as T) : null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

/**
 * Delete the whole handover DB on logout so no tenant data leaks across sessions.
 */
export async function purgeTenantData(): Promise<void> {
  try {
    if (typeof window !== 'undefined' && window.indexedDB?.deleteDatabase) {
      await new Promise<void>((resolve) => {
        try {
          const req = window.indexedDB.deleteDatabase(DB_NAME);
          req.onsuccess = () => resolve();
          req.onerror = () => resolve();
          req.onblocked = () => resolve();
        } catch {
          resolve();
        }
      });
    }
  } catch {
    /* ignore */
  }
}

/**
 * Image compressor utility using canvas resize (1000px max dimension, 0.75 quality)
 * Reduces 5MB photos down to ~80-120KB for seamless storage and transmission.
 * Phase 5 harden (fallback safe): never resolve with the raw uncompressed data URL —
 * on any decode/canvas failure resolve '' so callers can surface an error instead
 * of persisting a multi-MB string. Rejects non-image inputs.
 */
export function compressImageFile(file: File): Promise<string> {
  return new Promise((resolve) => {
    if (!file.type.startsWith('image/')) return resolve('');
    if (file.size > 10 * 1024 * 1024) return resolve('');
    const reader = new FileReader();
    reader.onload = (e) => {
      const rawUrl = e.target?.result as string;
      if (!rawUrl) return resolve('');
      const img = new Image();
      img.onload = () => {
        try {
          const canvas = document.createElement('canvas');
          let width = img.width;
          let height = img.height;
          if (!width || !height) return resolve('');
          const maxDim = 1000;
          if (width > maxDim || height > maxDim) {
            if (width > height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          canvas.width = width;
          canvas.height = height;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, width, height);
            resolve(canvas.toDataURL('image/jpeg', 0.75));
          } else {
            resolve('');
          }
        } catch {
          resolve('');
        }
      };
      img.onerror = () => resolve('');
      img.src = rawUrl;
    };
    reader.onerror = () => resolve('');
    reader.readAsDataURL(file);
  });
}

const API_BASE = (import.meta.env.VITE_API_URL ?? 'http://localhost:4000/api/v1').replace(/\/$/, '');
const API_KEY = import.meta.env.VITE_PUBLIC_API_KEY ?? '';

/**
 * Resolve a stored media reference into a renderable URL for <img>/<video>.
 * Keeps /uploads/..., data: and external http(s) URLs unchanged; anything else
 * (bare fileRefs, relative paths, markers) is returned as-is too in this codebase.
 */
export function resolveMediaUrl(url: string | null | undefined): string {
  if (!url) return '';
  if (url.startsWith('data:') || url.startsWith('blob:') || url.startsWith('http://') || url.startsWith('https://')) {
    return url;
  }
  if (url.startsWith('/uploads') || url.startsWith('/api/v1/')) {
    const origin = API_BASE.replace(/\/api\/v1\/?$/, '');
    return `${origin}${url}`;
  }
  return url;
}

async function dataUrlToBuffer(dataUrl: string): Promise<{ buffer: ArrayBuffer; mime: string }> {
  const commaIdx = dataUrl.indexOf(',');
  const meta = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const b64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
  const mime = (meta.match(/^data:([^;]+)/) || [])?.[1] || 'video/mp4';
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return { buffer: bytes.buffer as ArrayBuffer, mime };
}

/**
 * Upload a handover inspection video (base64 data URL) to the public multipart
 * endpoint. The binary is written to backend disk and a stable /uploads/... URL
 * is returned — videos are NEVER sent as base64 JSON to the backend.
 */
export async function uploadHandoverVideo(fileRef: string, videoDataUrl: string): Promise<string> {
  if (!videoDataUrl) return '';
  if (!videoDataUrl.startsWith('data:')) return videoDataUrl;

  const { buffer, mime } = await dataUrlToBuffer(videoDataUrl);
  const ext = mime.includes('webm') ? 'webm' : mime.includes('quicktime') ? 'mov' : mime.includes('m4v') ? 'm4v' : 'mp4';
  const blob = new Blob([buffer], { type: mime });

  const form = new FormData();
  form.append('video', blob, `${fileRef || 'handover'}.${ext}`);

  const res = await fetch(`${API_BASE}/public/handover/video`, {
    method: 'POST',
    headers: { 'x-api-key': API_KEY },
    body: form,
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((data as any)?.message ?? 'Video upload failed');
  return (data as { videoUrl?: string })?.videoUrl ?? '';
}
