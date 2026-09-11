import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomUUID } from 'crypto';
import { promises as fs } from 'fs';
import { join } from 'path';

export interface StoredFile {
  fileRef: string;
  url: string;
  mime: string;
  size: number;
  originalName: string;
}

export const ALLOWED_UPLOAD_EXTS = ['pdf', 'jpg', 'jpeg', 'png', 'webp'] as const;

function sanitizeExt(originalName: string): string | null {
  const ext = (originalName.split('.').pop() ?? '').toLowerCase().slice(0, 10);
  if ((ALLOWED_UPLOAD_EXTS as readonly string[]).includes(ext)) return ext;
  return null;
}

/** Magic-byte (first bytes) verification for PDF/JPEG/PNG/WebP. */
export function assertMagicBytes(buffer: Buffer, mime: string): void {
  if (buffer.length < 4) throw new Error('File too small to verify');
  const b = buffer;
  if (mime === 'application/pdf') {
    // %PDF
    if (!(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) {
      throw new Error('File content does not match PDF signature');
    }
    return;
  }
  if (mime === 'image/jpeg') {
    // FF D8 FF
    if (!(b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff)) {
      throw new Error('File content does not match JPEG signature');
    }
    return;
  }
  if (mime === 'image/png') {
    // 89 50 4E 47 0D 0A 1A 0A
    const sig = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];
    if (b.length < 8 || !sig.every((v, i) => b[i] === v)) {
      throw new Error('File content does not match PNG signature');
    }
    return;
  }
  if (mime === 'image/webp') {
    // RIFF....WEBP
    const riff = b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46;
    const webp = b.length >= 12 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50;
    if (!riff || !webp) throw new Error('File content does not match WebP signature');
    return;
  }
  throw new Error('Unsupported mime for signature check');
}
/**
 * Local-disk object store. Same interface an S3 provider would expose,
 * so STORAGE_PROVIDER=s3 can replace it without touching callers.
 */
@Injectable()
export class StorageProvider {
  private readonly logger = new Logger(StorageProvider.name);

  constructor(private config: ConfigService) {}

  private get dir(): string {
    const configured = this.config.get<string>('app.uploadDir') ?? './uploads';
    return configured;
  }

  async save(buffer: Buffer, originalName: string, mime: string): Promise<StoredFile> {
    const dir = this.dir;
    await fs.mkdir(dir, { recursive: true });
    const ext = sanitizeExt(originalName);
    if (!ext) throw new Error('Invalid file extension');
    assertMagicBytes(buffer, mime);
    const fileRef = `${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;
    const full = join(dir, fileRef);
    await fs.mkdir(join(full, '..'), { recursive: true });
    await fs.writeFile(full, buffer);
    this.logger.log(`stored ${fileRef} (${buffer.length} bytes)`);
    return { fileRef, url: `/uploads/${fileRef.replace(/\\/g, '/')}`, mime, size: buffer.length, originalName };
  }
}
