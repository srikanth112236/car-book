import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { BlobServiceClient, ContainerClient, StorageSharedKeyCredential } from '@azure/storage-blob';
import { createHmac, randomUUID, timingSafeEqual } from 'crypto';
import { createReadStream, promises as fs } from 'fs';
import { extname, join, resolve, sep } from 'path';
import { Readable } from 'stream';

export interface StoredFile {
  fileRef: string;
  url: string;
  mime: string;
  size: number;
  originalName: string;
}

export interface StoredObject {
  stream: Readable;
  contentType?: string;
  contentLength?: number;
}

export const ALLOWED_UPLOAD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp', 'xlsx', 'json'] as const;
export const ALLOWED_VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v'] as const;

const MIME_BY_EXT: Record<string, string> = {
  pdf: 'application/pdf',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  json: 'application/json',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
};

function sanitizeExt(originalName: string): string | null {
  const ext = (originalName.split('.').pop() ?? '').toLowerCase().slice(0, 10);
  if ((ALLOWED_UPLOAD_EXTS as readonly string[]).includes(ext)) return ext;
  return null;
}

function sanitizeVideoExt(originalName: string): string | null {
  const ext = (originalName.split('.').pop() ?? '').toLowerCase().slice(0, 10);
  if ((ALLOWED_VIDEO_EXTS as readonly string[]).includes(ext)) return ext;
  return null;
}

function flag(name: string, fallback: boolean): boolean {
  const raw = process.env[name];
  if (raw === undefined || raw === '') return fallback;
  return ['1', 'true', 'yes', 'on'].includes(String(raw).toLowerCase());
}

function mimeFor(fileRef: string): string | undefined {
  const ext = extname(fileRef).replace('.', '').toLowerCase();
  return MIME_BY_EXT[ext];
}

/** Best-effort container sniff for MP4/M4V/WebM/MOV. Returns null when not decidable. */
export function sniffVideoContainer(buffer: Buffer): 'mp4' | 'webm' | 'mov' | null {
  if (buffer.length < 12) return null;
  const b = buffer;
  // MP4/M4V/MOV containers: ISO BMFF box starting with 'ftyp' at byte 4, or 'moov'.
  if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70) return 'mp4';
  if (b[4] === 0x6d && b[5] === 0x6f && b[6] === 0x6f && b[7] === 0x76) return 'mov'; // 'moov'
  // WebM (MKV): EBML header 1A 45 DF A3.
  if (b[0] === 0x1a && b[1] === 0x45 && b[2] === 0xdf && b[3] === 0xa3) return 'webm';
  return null;
}

/** Magic-byte (first bytes) verification for PDF/JPEG/PNG/WebP. */
export function assertMagicBytes(buffer: Buffer, mime: string): void {
  if (buffer.length < 4) throw new Error('File too small to verify');
  const b = buffer;
  if (mime === 'application/pdf') {
    if (!(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) {
      throw new Error('File content does not match PDF signature');
    }
    return;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
    if (!(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) {
      throw new Error('File content does not match JPEG signature');
    }
    return;
  }
  if (mime === 'image/png') {
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (b.length < 8 || !sig.every((v, i) => b[i] === v)) {
      throw new Error('File content does not match PNG signature');
    }
    return;
  }
  if (mime === 'image/webp') {
    const riff = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
    const webp = b.length >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
    if (!riff || !webp) throw new Error('File content does not match WebP signature');
    return;
  }
  throw new Error('Unsupported mime for signature check');
}

/**
 * Media object store.
 *
 * Production is Azure Blob Storage only (`STORAGE_PROVIDER=azure`).
 * Local disk remains available for development/test. Private media is still
 * served through the app's signed, expiring URL and audit path; Azure never
 * receives public KYC URLs.
 */
@Injectable()
export class StorageProvider implements OnModuleInit {
  private readonly logger = new Logger(StorageProvider.name);
  private provider = 'local';
  private azure: { container: ContainerClient; containerName: string } | null = null;

  constructor(private config: ConfigService) {}

  async onModuleInit() {
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    this.provider = String(process.env.STORAGE_PROVIDER || 'local').toLowerCase();

    if (this.provider === 'azure') {
      await this.initAzure(isProd);
      return;
    }

    if (this.provider !== 'local') {
      throw new Error(`Unsupported STORAGE_PROVIDER '${this.provider}'. Use 'azure' in production or 'local' in development.`);
    }

    if (isProd) {
      throw new Error('Azure Blob Storage is required in production (STORAGE_PROVIDER=azure)');
    }
    if (!(process.env.MEDIA_SIGNING_SECRET || '').trim()) {
      this.logger.warn('MEDIA_SIGNING_SECRET not set; development fallback is in use');
    }
  }

  private async initAzure(isProd: boolean) {
    const connectionString = String(process.env.AZURE_STORAGE_CONNECTION_STRING || '').trim();
    const accountName = String(process.env.AZURE_STORAGE_ACCOUNT_NAME || '').trim();
    const accountKey = String(process.env.AZURE_STORAGE_ACCOUNT_KEY || '').trim();
    const containerName = String(process.env.AZURE_STORAGE_CONTAINER || 'car-rental-media').trim();

    let service: BlobServiceClient;
    if (connectionString) {
      service = BlobServiceClient.fromConnectionString(connectionString);
    } else if (accountName && accountKey) {
      service = new BlobServiceClient(
        `https://${accountName}.blob.core.windows.net`,
        new StorageSharedKeyCredential(accountName, accountKey),
      );
    } else {
      throw new Error(
        'Azure Blob Storage is not configured: set AZURE_STORAGE_CONNECTION_STRING or AZURE_STORAGE_ACCOUNT_NAME + AZURE_STORAGE_ACCOUNT_KEY',
      );
    }

    const container = service.getContainerClient(containerName);
    const createContainer = flag('AZURE_STORAGE_CREATE_CONTAINER', !isProd);
    if (createContainer) {
      await container.createIfNotExists();
    }
    if (!(await container.exists())) {
      throw new Error(`Azure Blob container '${containerName}' does not exist`);
    }

    if (isProd && !(process.env.MEDIA_SIGNING_SECRET || '').trim()) {
      throw new Error('MEDIA_SIGNING_SECRET is required in production (private media signing)');
    }

    this.azure = { container, containerName };
    this.logger.log(`Azure Blob Storage enabled (container: ${containerName})`);
  }

  getProviderName(): string {
    return this.provider;
  }

  isAzure(): boolean {
    return this.provider === 'azure';
  }

  private container(): ContainerClient {
    if (!this.azure) throw new Error('Azure Blob Storage is not initialised');
    return this.azure.container;
  }

  private get dir(): string {
    return this.config.get<string>('app.uploadDir') ?? './uploads';
  }

  private localPath(fileRef: string): string | null {
    const dir = resolve(this.dir);
    const full = resolve(dir, fileRef);
    return full.startsWith(dir + sep) ? full : null;
  }

  private async uploadAzure(fileRef: string, buffer: Buffer, mime: string, originalName?: string) {
    const blob = this.container().getBlockBlobClient(fileRef);
    await blob.uploadData(buffer, {
      blobHTTPHeaders: { blobContentType: mime },
      metadata: originalName ? { originalName: encodeURIComponent(originalName).slice(0, 1000) } : undefined,
    });
  }

  async save(buffer: Buffer, originalName: string, mime: string): Promise<StoredFile> {
    const ext = sanitizeExt(originalName);
    if (!ext) throw new Error('Invalid file extension');
    assertMagicBytes(buffer, mime);
    const now = new Date();
    const fileRef = `${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;

    if (this.isAzure()) {
      await this.uploadAzure(`public/${fileRef}`, buffer, mime, originalName);
      return {
        fileRef,
        url: `/api/v1/media/public/${fileRef.replace(/\\/g, '/')}`,
        mime,
        size: buffer.length,
        originalName,
      };
    }

    const full = this.localPath(fileRef);
    if (!full) throw new Error('Invalid file reference');
    await fs.mkdir(join(full, '..'), { recursive: true });
    await fs.writeFile(full, buffer);
    this.logger.log(`stored ${fileRef} (${buffer.length} bytes)`);
    return { fileRef, url: `/uploads/${fileRef.replace(/\\/g, '/')}`, mime, size: buffer.length, originalName };
  }

  async saveVideo(buffer: Buffer, originalName: string, mime: string): Promise<StoredFile> {
    const ext = sanitizeVideoExt(originalName);
    if (!ext) throw new Error('Invalid video file extension');
    if (buffer.length < 128) throw new Error('Video file is too small to be valid');
    const detected = sniffVideoContainer(buffer);
    if (detected && detected !== ext) {
      throw new Error(`Video content looks like ${detected}, not .${ext}`);
    }
    const now = new Date();
    const fileRef = `private/handover/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;

    if (this.isAzure()) {
      await this.uploadAzure(fileRef, buffer, mime, originalName);
    } else {
      const full = this.localPath(fileRef);
      if (!full) throw new Error('Invalid file reference');
      await fs.mkdir(join(full, '..'), { recursive: true });
      await fs.writeFile(full, buffer);
    }
    this.logger.log(`stored handover video ${fileRef} (${buffer.length} bytes)`);
    const exp = Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    return {
      fileRef,
      url: this.signedPrivateUrl(fileRef, exp),
      mime,
      size: buffer.length,
      originalName,
    };
  }

  /** Private media is written under a private prefix and served only via signed URL. */
  async savePrivate(
    buffer: Buffer,
    originalName: string,
    mime: string,
    category: 'kyc' | 'handover' | 'signature' | 'vehicle' | 'general' | 'contract' | 'export' | 'dispute' | 'support',
    ttlSeconds = 7 * 24 * 3600,
    companyId?: string,
  ): Promise<StoredFile> {
    const ext = sanitizeExt(originalName) || sanitizeVideoExt(originalName);
    if (!ext) throw new Error('Invalid private media extension');
    if (mime.startsWith('image/')) assertMagicBytes(buffer, mime);
    const now = new Date();
    const fileRef = `private/${category}/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;

    if (this.isAzure()) {
      await this.uploadAzure(fileRef, buffer, mime, originalName);
    } else {
      const full = this.localPath(fileRef);
      if (!full) throw new Error('Invalid file reference');
      await fs.mkdir(join(full, '..'), { recursive: true });
      await fs.writeFile(full, buffer);
    }

    const exp = Math.floor(Date.now() / 1000) + ttlSeconds;
    return {
      fileRef,
      url: this.signedPrivateUrl(fileRef, exp, companyId),
      mime,
      size: buffer.length,
      originalName,
    };
  }

  /** Public marketing/vehicle image. Never use for KYC or contracts. */
  async savePublicImage(buffer: Buffer, originalName: string, mime: string): Promise<StoredFile> {
    const ext = sanitizeExt(originalName);
    if (!ext || !['jpg', 'jpeg', 'png', 'webp'].includes(ext)) {
      throw new Error('Invalid image extension');
    }
    assertMagicBytes(buffer, mime);
    const now = new Date();
    const fileRef = `public/${now.getFullYear()}/${String(now.getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;

    if (this.isAzure()) {
      await this.uploadAzure(fileRef, buffer, mime, originalName);
    } else {
      const full = this.localPath(fileRef);
      if (!full) throw new Error('Invalid file reference');
      await fs.mkdir(join(full, '..'), { recursive: true });
      await fs.writeFile(full, buffer);
    }

    return {
      fileRef,
      url: `/api/v1/media/public/${fileRef.replace(/^public\//, '')}`,
      mime,
      size: buffer.length,
      originalName,
    };
  }

  async getFile(fileRef: string): Promise<StoredObject | null> {
    if (this.isAzure()) {
      const blob = this.container().getBlobClient(fileRef);
      try {
        const response = await blob.download();
        const stream = response.readableStreamBody as unknown as Readable | undefined;
        if (!stream) return null;
        return {
          stream,
          contentType: response.contentType || mimeFor(fileRef),
          contentLength: response.contentLength,
        };
      } catch (error: any) {
        if (error?.statusCode === 404 || error?.code === 'BlobNotFound') return null;
        throw error;
      }
    }

    const full = this.localPath(fileRef);
    if (!full) return null;
    try {
      const stat = await fs.stat(full);
      if (!stat.isFile()) return null;
      return { stream: createReadStream(full), contentType: mimeFor(fileRef), contentLength: stat.size };
    } catch (error: any) {
      if (error?.code === 'ENOENT') return null;
      throw error;
    }
  }

  async deleteFile(fileRef: string): Promise<void> {
    try {
      if (this.isAzure()) {
        await this.container().getBlobClient(fileRef).deleteIfExists();
        return;
      }
      const full = this.localPath(fileRef);
      if (!full) return;
      await fs.unlink(full);
    } catch (err: any) {
      if (err?.code !== 'ENOENT') this.logger.warn(`delete ${fileRef} failed: ${err?.message}`);
    }
  }

  private mediaSecret(): string {
    const configured = (process.env.MEDIA_SIGNING_SECRET || '').trim();
    if (configured) return configured;
    if ((process.env.NODE_ENV || '').toLowerCase() === 'production') {
      throw new Error('MEDIA_SIGNING_SECRET is not configured');
    }
    return process.env.JWT_ACCESS_SECRET || 'dev-private-media-secret';
  }

  signedPrivateUrl(fileRef: string, exp?: number, companyId?: string): string {
    const expires = exp ?? Math.floor(Date.now() / 1000) + 7 * 24 * 3600;
    const payload = companyId ? `${fileRef}:${expires}:${companyId}` : `${fileRef}:${expires}`;
    const token = createHmac('sha256', this.mediaSecret()).update(payload).digest('base64url');
    const pathPart = fileRef.replace(/^private\//, '');
    let url = `/api/v1/media/private/${pathPart}?exp=${expires}&token=${token}`;
    if (companyId) url += `&cid=${encodeURIComponent(companyId)}`;
    return url;
  }

  verifyPrivateToken(fileRef: string, exp: string | number, token: string, companyId?: string): boolean {
    const expires = Number(exp);
    if (!Number.isFinite(expires) || expires < Math.floor(Date.now() / 1000)) return false;
    const payload = companyId ? `${fileRef}:${expires}:${companyId}` : `${fileRef}:${expires}`;
    const expected = createHmac('sha256', this.mediaSecret()).update(payload).digest('base64url');
    const a = Buffer.from(expected);
    const b = Buffer.from(token);
    return a.length === b.length && timingSafeEqual(a, b);
  }
}
