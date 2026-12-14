import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { promises as fs } from 'fs';
import { join, resolve } from 'path';
import * as crypto from 'crypto';
import { UploadSession, UploadSessionDocument } from './schemas/upload-session.schema';
import { StorageProvider, assertMagicBytes, sniffVideoContainer } from './storage.provider';
import { MalwareScannerService } from './malware-scanner.service';
import { AuthUser } from '../common/decorators/current-user.decorator';

const VIDEO_MIME = new Set(['video/mp4', 'video/webm', 'video/quicktime', 'video/x-m4v']);
const PHOTO_MIME = new Set(['image/jpeg', 'image/png', 'image/webp']);
const VIDEO_EXT = new Set(['mp4', 'webm', 'mov', 'm4v']);
const PHOTO_EXT = new Set(['jpg', 'jpeg', 'png', 'webp']);

@Injectable()
export class UploadSessionsService {
  private readonly logger = new Logger(UploadSessionsService.name);
  private readonly root = resolve(process.cwd(), 'uploads', 'tmp', 'sessions');

  constructor(
    @InjectModel(UploadSession.name) private sessions: Model<UploadSessionDocument>,
    private readonly storage: StorageProvider,
    private readonly scanner: MalwareScannerService,
  ) {}

  private extension(filename: string) {
    return (filename.split('.').pop() || '').toLowerCase();
  }

  private async cleanupExpired() {
    const expired = await this.sessions
      .find({ expiresAt: { $lt: new Date() }, status: { $ne: 'complete' } })
      .limit(50)
      .lean();
    for (const session of expired as any[]) {
      await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
    }
    await this.sessions.deleteMany({ expiresAt: { $lt: new Date() } });
  }

  async create(
    user: AuthUser,
    dto: { kind?: string; filename?: string; mime?: string; size?: number; chunkSize?: number },
  ) {
    await this.cleanupExpired();
    const kind = dto.kind === 'photo' ? 'photo' : dto.kind === 'video' ? 'video' : null;
    if (!kind) throw new BadRequestException('kind must be video or photo');
    const filename = String(dto.filename || '').slice(0, 180);
    const mime = String(dto.mime || '').toLowerCase();
    const size = Math.max(0, Number(dto.size) || 0);
    const ext = this.extension(filename);
    if (kind === 'video') {
      if (!VIDEO_MIME.has(mime) || !VIDEO_EXT.has(ext)) {
        throw new BadRequestException('A supported MP4, WebM, MOV or M4V video is required');
      }
      if (size <= 0 || size > 50 * 1024 * 1024) throw new BadRequestException('Video must be 50 MB or smaller');
    } else {
      if (!PHOTO_MIME.has(mime) || !PHOTO_EXT.has(ext)) {
        throw new BadRequestException('A supported JPG, PNG or WebP photo is required');
      }
      if (size <= 0 || size > 8 * 1024 * 1024) throw new BadRequestException('Photo must be 8 MB or smaller');
    }
    const chunkSize = Math.min(10 * 1024 * 1024, Math.max(1024 * 1024, Number(dto.chunkSize) || 5 * 1024 * 1024));
    const totalChunks = Math.ceil(size / chunkSize);
    if (totalChunks < 1 || totalChunks > 40) throw new BadRequestException('File has too many chunks');

    const session = await this.sessions.create({
      companyId: user.companyId,
      userId: user.sub,
      kind,
      filename,
      mime,
      size,
      chunkSize,
      totalChunks,
      received: [],
      status: 'uploading',
      tempDir: '',
      expiresAt: new Date(Date.now() + 24 * 3600 * 1000),
    });
    const tempDir = join(this.root, String(session._id));
    session.tempDir = tempDir;
    await session.save();
    await fs.mkdir(tempDir, { recursive: true });
    return {
      id: String(session._id),
      chunkSize,
      totalChunks,
      expiresAt: session.expiresAt,
    };
  }

  private async owned(user: AuthUser, id: string) {
    const session: any = await this.sessions.findOne({
      _id: id,
      companyId: user.companyId,
      userId: user.sub,
    });
    if (!session) throw new NotFoundException('Upload session not found');
    if (session.expiresAt.getTime() < Date.now()) {
      await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
      await this.sessions.deleteOne({ _id: session._id });
      throw new BadRequestException('Upload session expired');
    }
    return session;
  }

  async putChunk(user: AuthUser, id: string, index: number, file?: Express.Multer.File) {
    const session = await this.owned(user, id);
    if (session.status !== 'uploading') throw new BadRequestException('Upload session is not accepting chunks');
    if (!file?.buffer?.length) throw new BadRequestException('No chunk data');
    if (!Number.isInteger(index) || index < 0 || index >= session.totalChunks) {
      throw new BadRequestException('Chunk index is out of range');
    }
    const expectedMax = session.chunkSize + 1024;
    if (file.size > expectedMax) throw new BadRequestException('Chunk is too large');
    await fs.writeFile(join(session.tempDir, `${index}.part`), file.buffer);
    const received = [...new Set([...(session.received || []), index])].sort((a, b) => a - b);
    session.received = received;
    await session.save();
    return { id, received, totalChunks: session.totalChunks, complete: received.length === session.totalChunks };
  }

  async status(user: AuthUser, id: string) {
    const session: any = await this.owned(user, id);
    return {
      id: String(session._id),
      status: session.status,
      received: session.received || [],
      totalChunks: session.totalChunks,
      chunkSize: session.chunkSize,
      fileRef: session.fileRef,
      url: session.url,
    };
  }

  async complete(user: AuthUser, id: string, checksum?: string) {
    const session = await this.owned(user, id);
    if (session.status === 'complete' && session.fileRef) {
      return { id, fileRef: session.fileRef, url: session.url, sha256: session.sha256 };
    }
    if (session.status !== 'uploading') throw new BadRequestException('Upload session cannot be completed');
    if ((session.received || []).length !== session.totalChunks) {
      throw new BadRequestException('Not every chunk has been uploaded');
    }

    const buffer = Buffer.alloc(session.size);
    let offset = 0;
    for (let index = 0; index < session.totalChunks; index += 1) {
      const chunk = await fs.readFile(join(session.tempDir, `${index}.part`));
      if (offset + chunk.length > buffer.length) throw new BadRequestException('Uploaded data is larger than declared');
      chunk.copy(buffer, offset);
      offset += chunk.length;
    }
    if (offset !== session.size) throw new BadRequestException('Uploaded data is smaller than declared');
    const sha256 = crypto.createHash('sha256').update(buffer).digest('hex');
    if (checksum && checksum.toLowerCase() !== sha256) {
      throw new BadRequestException('Upload checksum does not match');
    }

    if (session.kind === 'video') {
      if (!sniffVideoContainer(buffer)) throw new BadRequestException('File content is not a supported video');
    } else {
      if (!PHOTO_MIME.has(session.mime)) throw new BadRequestException('Invalid photo type');
      assertMagicBytes(buffer, session.mime);
    }
    // S16: scan the assembled file before it is stored.
    await this.scanner.assertClean(buffer, session.filename, session.mime);

    const stored = await this.storage.savePrivate(
      buffer,
      session.filename,
      session.mime,
      'handover',
      30 * 24 * 3600,
      session.companyId,
    );
    session.status = 'complete';
    session.fileRef = stored.fileRef;
    session.url = stored.url;
    session.sha256 = sha256;
    await session.save();
    await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
    this.logger.log(
      `Chunked ${session.kind} upload complete: ${session.size} bytes, ${session.totalChunks} chunks, company ${session.companyId}`,
    );
    return { id, fileRef: stored.fileRef, url: stored.url, sha256, mime: stored.mime, size: stored.size };
  }

  async abort(user: AuthUser, id: string) {
    const session = await this.owned(user, id);
    session.status = 'aborted';
    await session.save();
    await fs.rm(session.tempDir, { recursive: true, force: true }).catch(() => undefined);
    return { id, aborted: true };
  }
}
