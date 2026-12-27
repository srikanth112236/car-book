import { SOUND_CATALOG, type SoundCatalogItem } from '../../../wheelhouse-shared/src/audio/soundCatalog';

export interface SoundCacheStats {
  supported: boolean;
  fileCount: number;
  totalBytes: number;
  cacheDir: string | null;
}

export interface EnsureSoundCachedOptions {
  baseUrl?: string;
  expectedSha256?: string;
}

type FileSystemLike = {
  cacheDirectory?: string | null;
  getInfoAsync: (uri: string, opts?: { size?: boolean }) => Promise<{ exists: boolean; size?: number }>;
  makeDirectoryAsync: (uri: string, opts?: { intermediates?: boolean }) => Promise<void>;
  downloadAsync: (from: string, to: string) => Promise<{ uri: string; status: number }>;
  readDirectoryAsync: (uri: string) => Promise<string[]>;
  readAsStringAsync: (uri: string, opts?: { encoding?: string }) => Promise<string>;
  deleteAsync: (uri: string, opts?: { idempotent?: boolean }) => Promise<void>;
};

const CACHE_SUBDIR = 'kwiqdo-sounds/';
const inflightDownloads = new Map<string, Promise<string | null>>();

function getFileSystem(): FileSystemLike | null {
  try {
    // Lazy require avoids crashing when optional `expo-file-system` is absent.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-file-system') as FileSystemLike;
    if (mod && typeof mod.downloadAsync === 'function' && mod.cacheDirectory) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

function getCacheDir(fs: FileSystemLike): string | null {
  if (!fs.cacheDirectory) return null;
  const base = fs.cacheDirectory.endsWith('/') ? fs.cacheDirectory : `${fs.cacheDirectory}/`;
  return `${base}${CACHE_SUBDIR}`;
}

function findCdnSound(soundId: string): SoundCatalogItem | null {
  const item = SOUND_CATALOG.find((entry) => entry.id === soundId);
  if (!item || item.bundle !== 'cdn') return null;
  return item;
}

function targetFileUri(cacheDir: string, fileKey: string): string {
  const safeKey = fileKey.replace(/[^a-zA-Z0-9_-]/g, '');
  return `${cacheDir}${safeKey}.wav`;
}

async function verifySha256(
  fs: FileSystemLike,
  fileUri: string,
  expectedSha256: string,
): Promise<boolean> {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const Crypto = require('expo-crypto') as typeof import('expo-crypto');
    if (typeof Crypto.digestStringAsync !== 'function') return true;
    const base64 = await fs.readAsStringAsync(fileUri, { encoding: 'base64' });
    const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, base64);
    return digest.toLowerCase() === expectedSha256.trim().toLowerCase();
  } catch {
    return true;
  }
}

/** Return the local `file://` URI if the CDN sound is already cached. */
export async function getCachedSoundUri(soundId: string): Promise<string | null> {
  const item = findCdnSound(soundId);
  const fs = getFileSystem();
  if (!item || !fs) return null;
  const dir = getCacheDir(fs);
  if (!dir) return null;
  const uri = targetFileUri(dir, item.fileKey);
  try {
    const info = await fs.getInfoAsync(uri);
    return info.exists ? uri : null;
  } catch {
    return null;
  }
}

/**
 * Download and cache a CDN sound once, deduplicating concurrent requests.
 * Returns `null` on unsupported runtimes or failures so callers fall back to
 * a core bundled sound.
 */
export function ensureSoundCached(
  soundId: string,
  opts?: EnsureSoundCachedOptions,
): Promise<string | null> {
  const existing = inflightDownloads.get(soundId);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    const item = findCdnSound(soundId);
    const fs = getFileSystem();
    if (!item || !fs) return null;
    const dir = getCacheDir(fs);
    if (!dir) return null;

    const cached = await getCachedSoundUri(soundId);
    if (cached) return cached;

    const baseUrl = String(opts?.baseUrl ?? '').trim().replace(/\/+$/, '');
    if (!baseUrl) return null;

    const destUri = targetFileUri(dir, item.fileKey);
    const sourceUrl = `${baseUrl}/${encodeURIComponent(item.fileKey)}.wav`;
    try {
      await fs.makeDirectoryAsync(dir, { intermediates: true });
      const result = await fs.downloadAsync(sourceUrl, destUri);
      if (result.status < 200 || result.status >= 300) {
        await fs.deleteAsync(destUri, { idempotent: true }).catch(() => undefined);
        return null;
      }
      if (opts?.expectedSha256) {
        const ok = await verifySha256(fs, result.uri, opts.expectedSha256);
        if (!ok) {
          await fs.deleteAsync(result.uri, { idempotent: true }).catch(() => undefined);
          return null;
        }
      }
      return result.uri;
    } catch {
      await fs.deleteAsync(destUri, { idempotent: true }).catch(() => undefined);
      return null;
    }
  })().finally(() => {
    inflightDownloads.delete(soundId);
  });

  inflightDownloads.set(soundId, task);
  return task;
}

export async function getSoundCacheStats(): Promise<SoundCacheStats> {
  const fs = getFileSystem();
  if (!fs) {
    return { supported: false, fileCount: 0, totalBytes: 0, cacheDir: null };
  }
  const dir = getCacheDir(fs);
  if (!dir) {
    return { supported: false, fileCount: 0, totalBytes: 0, cacheDir: null };
  }
  try {
    const info = await fs.getInfoAsync(dir);
    if (!info.exists) {
      return { supported: true, fileCount: 0, totalBytes: 0, cacheDir: dir };
    }
    const files = await fs.readDirectoryAsync(dir);
    let totalBytes = 0;
    for (const file of files) {
      const fInfo = await fs.getInfoAsync(`${dir}${file}`, { size: true }).catch(() => null);
      if (fInfo?.exists && typeof fInfo.size === 'number') totalBytes += fInfo.size;
    }
    return { supported: true, fileCount: files.length, totalBytes, cacheDir: dir };
  } catch {
    return { supported: true, fileCount: 0, totalBytes: 0, cacheDir: dir };
  }
}

export async function clearSoundCache(): Promise<void> {
  const fs = getFileSystem();
  if (!fs) return;
  const dir = getCacheDir(fs);
  if (!dir) return;
  try {
    await fs.deleteAsync(dir, { idempotent: true });
  } catch {
    /* clearing cache is best-effort */
  }
}
