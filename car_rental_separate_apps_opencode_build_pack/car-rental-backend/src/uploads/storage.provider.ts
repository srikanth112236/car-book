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
export const ALLOWED_VIDEO_EXTS = ['mp4', 'webm', 'mov', 'm4v'] as const;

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
    // %PDF
    if (!(b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46)) {
      throw new Error('File content does not match PDF signature');
    }
    return;
  }
  if (mime === 'image/jpeg' || mime === 'image/jpg') {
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

  /**
   * Save a handover inspection video. Videos live under /uploads/handover/YYYY/MM/
   * and are served by the same static-assets mount, so stored URLs work everywhere
   * images already do.
   */
  async saveVideo(buffer: Buffer, originalName: string, mime: string): Promise<StoredFile> {
    const dir = this.dir;
    await fs.mkdir(dir, { recursive: true });
    const ext = sanitizeVideoExt(originalName);
    if (!ext) throw new Error('Invalid video file extension');
    if (buffer.length < 128) throw new Error('Video file is too small to be valid');
    const detected = sniffVideoContainer(buffer);
    if (detected && detected !== ext) {
      throw new Error(`Video content looks like ${detected}, not .${ext}`);
    }
    const fileRef = `handover/${new Date().getFullYear()}/${String(new Date().getMonth() + 1).padStart(2, '0')}/${randomUUID()}.${ext}`;
    const full = join(dir, fileRef);
    await fs.mkdir(join(full, '..'), { recursive: true });
    await fs.writeFile(full, buffer);
    this.logger.log(`stored handover video ${fileRef} (${buffer.length} bytes)`);
    return { fileRef, url: `/uploads/${fileRef.replace(/\\/g, '/')}`, mime, size: buffer.length, originalName };
  }
}
