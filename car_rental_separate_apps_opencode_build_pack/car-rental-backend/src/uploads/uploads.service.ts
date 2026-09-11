import { BadRequestException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { StorageProvider, StoredFile, assertMagicBytes } from './storage.provider';
import { Upload, UploadDocument } from './schemas/upload.schema';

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
    const stored = await this.storage.save(file.buffer, file.originalname, file.mimetype);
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
      });
    }
    return { ...stored, id: record ? String(record._id) : stored.fileRef, companyId };
  }

  /** Serve with company check: owner company must match requester company. */
  async getForCompany(companyId: string, id: string) {
    const rec: any = await this.uploads.findOne({
      $or: [{ _id: /^[0-9a-fA-F]{24}$/.test(id) ? id : undefined }, { fileRef: id }],
    }).lean();
    if (!rec) throw new NotFoundException('Upload not found');
    if (rec.companyId !== companyId) {
      throw new ForbiddenException('Cross-company upload access denied');
    }
    return rec;
  }
}
