import * as Crypto from 'expo-crypto';
import { getSoundById, type SoundCatalogItem } from '../../../wheelhouse-shared';

/**
 * On-demand downloader/cache for the 40 CDN sound pack `.wav` files.
 * `expo-file-system` is loaded lazily so builds without the native module
 * degrade cleanly to `null` (callers fall back to core bundled sounds).
 * Zero side effects on import.
 */

type FileSystemInfo = { exists: boolean; size?: number };

type FileSystemModule = {
  cacheDirectory?: string | null;
  getInfoAsync: (uri: string) => Promise<FileSystemInfo>;
  makeDirectoryAsync: (uri: string, opts?: { intermediates?: boolean }) => Promise<void>;
  downloadAsync: (
    url: string,
    fileUri: string,
  ) => Promise<{ uri: string; status: number }>;
  readAsStringAsync: (
    uri: string,
    opts?: { encoding?: string },
  ) => Promise<string>;
  readDirectoryAsync: (uri: string) => Promise<string[]>;
  deleteAsync: (uri: string, opts?: { idempotent?: boolean }) => Promise<void>;
  EncodingType?: { Base64?: string };
};

export interface EnsureSoundCachedOptions {
  baseUrl?: string;
  expectedSha256?: string;
}

export interface SoundCacheStats {
  available: boolean;
  fileCount: number;
  totalBytes: number;
}

const CACHE_SUBDIR = 'kwiqdo-sounds/';
const DEFAULT_BASE_URL = String(process.env.EXPO_PUBLIC_SOUND_PACK_URL ?? '').replace(/\/+$/, '');
const inflightDownloads = new Map<string, Promise<string | null>>();

function getFileSystem(): FileSystemModule | null {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('expo-file-system') as FileSystemModule;
    if (
      mod &&
      typeof mod.cacheDirectory === 'string' &&
      typeof mod.getInfoAsync === 'function' &&
      typeof mod.downloadAsync === 'function'
    ) {
      return mod;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveCacheDir(fs: FileSystemModule): string | null {
  const root = fs.cacheDirectory;
  if (!root) return null;
  return `${root.endsWith('/') ? root : `${root}/`}${CACHE_SUBDIR}`;
}

function resolveLocalUri(fs: FileSystemModule, item: SoundCatalogItem): string | null {
  const dir = resolveCacheDir(fs);
  if (!dir) return null;
  return `${dir}${item.fileKey}.wav`;
}

async function verifySha256(
  fs: FileSystemModule,
  fileUri: string,
  expectedSha256: string,
): Promise<boolean> {
  try {
    const base64 = await fs.readAsStringAsync(fileUri, {
      encoding: fs.EncodingType?.Base64 ?? 'base64',
    });
    const actual = await Crypto.digestStringAsync(
      Crypto.CryptoDigestAlgorithm.SHA256,
      base64,
    );
    return actual.toLowerCase() === expectedSha256.trim().toLowerCase();
  } catch {
    return false;
  }
}

/** Return local `file://` URI if the sound is already cached, else `null`. */
export async function getCachedSoundUri(soundId: string): Promise<string | null> {
  const item = getSoundById(soundId);
  if (!item || item.bundle !== 'cdn') return null;
  const fs = getFileSystem();
  if (!fs) return null;
  const uri = resolveLocalUri(fs, item);
  if (!uri) return null;
  try {
    const info = await fs.getInfoAsync(uri);
    return info.exists ? uri : null;
  } catch {
    return null;
  }
}

/**
 * Ensure a CDN sound is downloaded and cached locally.
 * Deduplicates concurrent downloads per `soundId` and falls back to `null`
 * on missing `expo-file-system`, missing baseUrl, checksum mismatch, or network error.
 */
export async function ensureSoundCached(
  soundId: string,
  opts: EnsureSoundCachedOptions = {},
): Promise<string | null> {
  const item = getSoundById(soundId);
  if (!item || item.bundle !== 'cdn') return null;

  const fs = getFileSystem();
  if (!fs) return null;

  const existing = await getCachedSoundUri(soundId);
  if (existing) return existing;

  const inflight = inflightDownloads.get(soundId);
  if (inflight) return inflight;

  const baseUrl = String(opts.baseUrl ?? DEFAULT_BASE_URL).trim().replace(/\/+$/, '');
  if (!baseUrl) return null;

  const task = (async (): Promise<string | null> => {
    const dir = resolveCacheDir(fs);
    const destUri = resolveLocalUri(fs, item);
    if (!dir || !destUri) return null;
    try {
      const dirInfo = await fs.getInfoAsync(dir);
      if (!dirInfo.exists) {
        await fs.makeDirectoryAsync(dir, { intermediates: true });
      }
      const remoteUrl = `${baseUrl}/${encodeURIComponent(item.fileKey)}.wav`;
      const result = await fs.downloadAsync(remoteUrl, destUri);
      if (!result || result.status < 200 || result.status >= 300) {
        await fs.deleteAsync(destUri, { idempotent: true }).catch(() => undefined);
        return null;
      }
      if (opts.expectedSha256) {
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
    } finally {
      inflightDownloads.delete(soundId);
    }
  })();

  inflightDownloads.set(soundId, task);
  return task;
}

/** Return count and total bytes of cached CDN sound files. */
export async function getSoundCacheStats(): Promise<SoundCacheStats> {
  const fs = getFileSystem();
  if (!fs) return { available: false, fileCount: 0, totalBytes: 0 };
  const dir = resolveCacheDir(fs);
  if (!dir) return { available: false, fileCount: 0, totalBytes: 0 };
  try {
    const dirInfo = await fs.getInfoAsync(dir);
    if (!dirInfo.exists) return { available: true, fileCount: 0, totalBytes: 0 };
    const entries = await fs.readDirectoryAsync(dir);
    let totalBytes = 0;
    let fileCount = 0;
    for (const name of entries) {
      if (!name.endsWith('.wav')) continue;
      const info = await fs.getInfoAsync(`${dir}${name}`).catch(() => ({ exists: false, size: 0 }));
      if (info.exists) {
        fileCount += 1;
        totalBytes += Number(info.size ?? 0) || 0;
      }
    }
    return { available: true, fileCount, totalBytes };
  } catch {
    return { available: false, fileCount: 0, totalBytes: 0 };
  }
}

/** Delete all cached CDN sound pack files. */
export async function clearSoundCache(): Promise<void> {
  const fs = getFileSystem();
  if (!fs) return;
  const dir = resolveCacheDir(fs);
  if (!dir) return;
  try {
    await fs.deleteAsync(dir, { idempotent: true });
  } catch {
    /* best-effort cleanup */
  }
}
