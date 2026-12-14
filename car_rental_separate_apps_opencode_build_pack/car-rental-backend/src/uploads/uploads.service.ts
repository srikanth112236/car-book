import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as crypto from 'crypto';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { StorageProvider, StoredFile, assertMagicBytes } from './storage.provider';
import { Upload, UploadDocument } from './schemas/upload.schema';
import { MalwareScannerService } from './malware-scanner.service';
import { retentionUntilFor } from './media-retention';

const ALLOWED_MIME = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
  'image/webp',
]);

const ALLOWED_EXT = new Set(['pdf', 'jpg', 'jpeg', 'png', 'webp']);

@Injectable()
export class UploadsService {
  constructor(
    private storage: StorageProvider,
    private config: ConfigService,
    @InjectModel(Upload.name) private uploads: Model<UploadDocument>,
    private readonly scanner: MalwareScannerService,
  ) {}

  async upload(
    file: Express.Multer.File | undefined,
    companyId?: string,
    ownerId?: string,
    purpose?: string,
  ): Promise<StoredFile & { id: string; companyId?: string }> {
    if (!file) throw new BadRequestException('No file provided');
    const maxMb = this.config.get<number>('app.maxUploadMb') ?? 10;
    if (file.size > maxMb * 1024 * 1024) {
      throw new BadRequestException(`File exceeds ${maxMb} MB`);
    }
    if (!ALLOWED_MIME.has(file.mimetype)) {
      throw new BadRequestException('Only PDF, JPG, PNG or WebP files are allowed');
    }
    const ext = file.originalname.split('.').pop()?.toLowerCase();
    if (!ext || !ALLOWED_EXT.has(ext)) {
      throw new BadRequestException('Invalid file extension');
    }
    // Phase 5 harden: magic-byte check on first bytes (PDF/JPEG/PNG/WebP).
    try {
      assertMagicBytes(file.buffer, file.mimetype);
    } catch {
      throw new BadRequestException('File content does not match its declared type');
    }
    // S16: scan before anything reaches storage; fails closed on engine error.
    const scan = await this.scanner.assertClean(file.buffer, file.originalname, file.mimetype);
    // Vehicle/driver documents are private; downloads are signed and expiring.
    const stored = await this.storage.savePrivate(file.buffer, file.originalname, file.mimetype, 'vehicle', 30 * 24 * 3600, companyId);
    // Persist upload metadata scoped to company
    let record: any = null;
    if (companyId) {
      record = await this.uploads.create({
        companyId,
        ownerId,
        filename: file.originalname,
        fileRef: stored.fileRef,
        mime: file.mimetype,
        size: file.size,
        purpose,
        sha256: crypto.createHash('sha256').update(file.buffer).digest('hex'),
        avStatus: 'clean',
        avEngine: scan.engine,
        retentionUntil: retentionUntilFor('vehicle'),
      });
    }
    return { ...stored, id: record ? String(record._id) : stored.fileRef, companyId };
  }

  /** Public vehicle/marketing image (no signed URL, immutable cache). */
  async uploadPublicImage(
    file: Express.Multer.File | undefined,
    companyId?: string,
    ownerId?: string,
    purpose?: string,
  ): Promise<StoredFile & { id: string }> {
    if (!file) throw new BadRequestException('No file provided');
    const maxMb = 8;
    if (file.size > maxMb * 1024 * 1024) {
      throw new BadRequestException(`Image exceeds ${maxMb} MB`);
    }
    const allowed = new Set(['image/jpeg', 'image/png', 'image/webp']);
    if (!allowed.has(file.mimetype)) {
      throw new BadRequestException('Only JPG, PNG or WebP images are allowed');
    }
    await this.scanner.assertClean(file.buffer, file.originalname, file.mimetype);
    const stored = await this.storage.savePublicImage(file.buffer, file.originalname, file.mimetype);
    return { ...stored, id: stored.fileRef };
  }

  /** Serve with company check: owner company must match requester company. */
  async getForCompany(companyId: string, id: string) {
    const query = {
      $or: [
        ...(/^[0-9a-fA-F]{24}$/.test(id) ? [{ _id: id }] : []),
        { fileRef: id },
      ],
    };
    const rec: any = await this.uploads.findOne(query).lean();
    if (!rec) throw new NotFoundException('Upload not found');
    if (rec.companyId !== companyId) {
      throw new ForbiddenException('Cross-company upload access denied');
    }
    return rec;
  }

  async setEvidence(
    companyId: string,
    id: string,
    dto: { avStatus?: string; avEngine?: string; legalHold?: boolean; retentionUntil?: string },
  ) {
    const rec: any = await this.getForCompany(companyId, id);
    if (dto?.avStatus !== undefined) {
      if (!['pending', 'clean', 'rejected', 'not_scanned'].includes(String(dto.avStatus))) {
        throw new BadRequestException('Invalid AV status');
      }
      rec.avStatus = dto.avStatus;
      rec.avCheckedAt = new Date();
    }
    if (dto?.avEngine !== undefined) rec.avEngine = String(dto.avEngine).slice(0, 120);
    if (dto?.legalHold !== undefined) rec.legalHold = Boolean(dto.legalHold);
    if (dto?.retentionUntil) rec.retentionUntil = new Date(dto.retentionUntil);
    await this.uploads.updateOne({ _id: rec._id, companyId }, { $set: {
      avStatus: rec.avStatus,
      avCheckedAt: rec.avCheckedAt,
      avEngine: rec.avEngine,
      legalHold: rec.legalHold,
      retentionUntil: rec.retentionUntil,
    } });
    return this.getForCompany(companyId, id);
  }

  /** Delete private media metadata and the stored object (retention/erasure). */
  async remove(companyId: string, id: string) {
    const rec: any = await this.getForCompany(companyId, id);
    await this.storage.deleteFile(rec.fileRef);
    await this.uploads.deleteOne({ _id: rec._id, companyId });
    return { deleted: true, id: String(rec._id), fileRef: rec.fileRef };
  }
}
