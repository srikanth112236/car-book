import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { AuditLogService } from '../../common/audit/audit-log.service';
import type { AuthUser } from '../../common/decorators/current-user.decorator';
import { assertResourceBranch, assertSameCompany } from '../../common/utils/scope.util';
import { assertMagicBytes, StorageProvider } from '../../uploads/storage.provider';
import { Booking, BookingDocument } from '../../bookings/schemas/booking.schema';
import { Vehicle, VehicleDocument } from '../schemas/vehicle.schema';
import { Geofence, GeofenceDocument } from '../schemas/geofence.schema';
import { EquipmentShift, EquipmentShiftDocument } from './schemas/equipment-shift.schema';
import {
  EQUIPMENT_SHIFT_MAX_PINGS,
  buildEquipmentShiftEvidenceBundle,
  computeHourMeterSummary,
  computeShiftActivity,
  isCommercialEquipmentClass,
  normalizeAttachmentCheck,
  normalizeCoordinates,
  normalizeGeofenceSnapshot,
  normalizeHourMeterPhoto,
  normalizeOperatorCheck,
  normalizeShiftLogEntry,
  normalizeShiftPing,
  parseHourMeterReading,
  resolveEquipmentHourMismatchToleranceHours,
  resolveEquipmentIdleThresholdMinutes,
  sha256Hex,
} from './equipment-shift.rules';

function plain(value: any): any {
  if (!value) return value;
  return typeof value.toObject === 'function' ? value.toObject() : value;
}

async function resolveQuery(value: any): Promise<any> {
  if (value && typeof value.lean === 'function') {
    if (typeof value.sort === 'function') {
      return value.lean();
    }
    return value.lean();
  }
  return value;
}

function validNow(value?: Date): Date {
  return value instanceof Date && Number.isFinite(value.getTime()) ? new Date(value.getTime()) : new Date();
}

function cleanId(value: unknown): string {
  return String(value ?? '').trim();
}

export interface EquipmentShiftOptions {
  now?: Date;
  env?: NodeJS.ProcessEnv;
}

export interface StartEquipmentShiftInput {
  bookingId: string;
  vehicleId?: string;
  projectSiteId?: string;
  geofenceId?: string;
  operator?: any;
  attachment?: any;
  hourMeterStartReading?: number;
  hourMeterStartPhoto?: any;
  location?: { lat?: number; lng?: number; moving?: boolean; engineOn?: boolean };
  notes?: string;
}

export interface ShiftPingInput {
  at?: string;
  lat?: number;
  lng?: number;
  moving?: boolean;
  engineOn?: boolean;
  speedKph?: number;
}

export interface ShiftLogInput {
  at?: string;
  type?: string;
  note?: string;
  hours?: number;
}

export interface EndEquipmentShiftInput {
  hourMeterEndReading?: number;
  hourMeterEndPhoto?: any;
  location?: { lat?: number; lng?: number; moving?: boolean; engineOn?: boolean };
  logEntries?: ShiftLogInput[];
  endNotes?: string;
}

/**
 * Commercial/heavy equipment shift proof (Chunk 6.4).
 *
 * - Start: hour-meter photo/reading proof, operator/attachment verification,
 *   geofence snapshot, optional start location.
 * - Activity: rider/operator pings assessed against the geofence snapshot for
 *   idle (stationary on site) and waiting (stationary off site) timers.
 * - Shift log: operator entries + system start/end lifecycle entries.
 * - End: hour-meter end photo/reading, rollback/mismatch checks, timer summary,
 *   deterministic dispute evidence bundle hash.
 */
@Injectable()
export class EquipmentShiftsService {
  private readonly logger = new Logger(EquipmentShiftsService.name);

  constructor(
    @InjectModel(EquipmentShift.name) private readonly shifts: Model<EquipmentShiftDocument>,
    @InjectModel(Booking.name) private readonly bookings: Model<BookingDocument>,
    @InjectModel(Vehicle.name) private readonly vehicles: Model<VehicleDocument>,
    @InjectModel(Geofence.name) private readonly geofences: Model<GeofenceDocument>,
    @Optional() private readonly auditLog?: AuditLogService,
    @Optional() private readonly storage?: StorageProvider,
  ) {}

  private async writeAudit(entry: any): Promise<void> {
    if (!this.auditLog) return;
    try {
      await this.auditLog.write(entry);
    } catch (error: any) {
      this.logger.warn(`equipment shift audit write failed: ${error?.message || error}`);
    }
  }

  private async loadShift(user: AuthUser, id: string): Promise<any> {
    const shiftId = cleanId(id);
    if (!shiftId) {
      throw new BadRequestException({
        code: 'EQUIPMENT_SHIFT_ID_REQUIRED',
        message: 'Equipment shift id is required',
      });
    }
    const shift: any = await resolveQuery(
      this.shifts.findOne({ companyId: user.companyId, shiftId }),
    );
    if (!shift) {
      throw new NotFoundException({
        code: 'EQUIPMENT_SHIFT_NOT_FOUND',
        message: 'Equipment shift not found',
        shiftId,
      });
    }
    assertSameCompany(user, shift.companyId);
    assertResourceBranch(user, shift.branchId);
    return plain(shift);
  }

  private assertOpen(shift: any): void {
    if (String(shift?.status) !== 'open') {
      throw new ConflictException({
        code: 'EQUIPMENT_SHIFT_ALREADY_CLOSED',
        message: `Equipment shift is already ${String(shift?.status || 'closed')}`,
        shiftId: shift?.shiftId,
        status: shift?.status,
      });
    }
  }

  async startShift(
    user: AuthUser,
    dto: StartEquipmentShiftInput,
    options: EquipmentShiftOptions = {},
  ) {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({
        code: 'EQUIPMENT_BOOKING_REQUIRED',
        message: 'Equipment shift payload is required',
      });
    }
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const bookingId = cleanId(dto.bookingId);
    if (!bookingId) {
      throw new BadRequestException({
        code: 'EQUIPMENT_BOOKING_REQUIRED',
        message: 'bookingId is required',
      });
    }
    const booking: any = await resolveQuery(
      this.bookings.findOne({ _id: bookingId, companyId: user.companyId }),
    );
    if (!booking) {
      throw new NotFoundException({
        code: 'BOOKING_NOT_FOUND',
        message: 'Booking not found',
        bookingId,
      });
    }
    assertSameCompany(user, booking.companyId);
    assertResourceBranch(user, booking.branchId);
    if (['Completed', 'Cancelled', 'No Show', 'Refunded'].includes(String(booking.status))) {
      throw new ConflictException({
        code: 'EQUIPMENT_BOOKING_CLOSED',
        message: `Equipment shift cannot start for a ${String(booking.status)} booking`,
        bookingId,
      });
    }
    const vehicleId = cleanId(dto.vehicleId || booking.vehicleId);
    if (!vehicleId) {
      throw new BadRequestException({
        code: 'EQUIPMENT_VEHICLE_REQUIRED',
        message: 'A vehicle/equipment id is required for the shift proof',
      });
    }
    const vehicle: any = await resolveQuery(
      this.vehicles.findOne({ _id: vehicleId, companyId: user.companyId }),
    );
    if (!vehicle) {
      throw new NotFoundException({
        code: 'VEHICLE_NOT_FOUND',
        message: 'Vehicle/equipment not found',
        vehicleId,
      });
    }
    const assetClass = String(vehicle.assetClass || booking.assetClass || '').trim().toLowerCase();
    if (!isCommercialEquipmentClass(assetClass)) {
      throw new BadRequestException({
        code: 'EQUIPMENT_SHIFT_NOT_APPLICABLE',
        message:
          'Commercial equipment shift proof applies only to hour-metered equipment classes (jcb, crane, equipment)',
        assetClass,
      });
    }
    const operator = normalizeOperatorCheck(dto.operator);
    const attachment = normalizeAttachmentCheck(dto.attachment);
    const startReading = parseHourMeterReading(dto.hourMeterStartReading, 'start');
    const startPhoto = normalizeHourMeterPhoto(dto.hourMeterStartPhoto, 'start');
    const previousEngineHours = Number(vehicle.engineHours ?? 0);
    if (
      Number.isFinite(previousEngineHours) &&
      previousEngineHours > 0 &&
      startReading < previousEngineHours
    ) {
      throw new BadRequestException({
        code: 'EQUIPMENT_HOUR_METER_ROLLBACK',
        message: `Start hour-meter reading (${startReading}) cannot be lower than the equipment's recorded engine hours (${previousEngineHours})`,
        startReading,
        previousEngineHours,
      });
    }
    const existingOpen: any = await resolveQuery(
      this.shifts.findOne({
        companyId: user.companyId,
        status: 'open',
        $or: [{ bookingId: String(booking._id) }, { vehicleId }],
      }),
    );
    if (existingOpen) {
      throw new ConflictException({
        code: 'EQUIPMENT_SHIFT_ALREADY_OPEN',
        message: 'An open equipment shift already exists for this booking or equipment',
        existingShiftId: existingOpen.shiftId,
      });
    }
    let geofence: Record<string, any> | undefined;
    const geofenceId = cleanId(dto.geofenceId);
    if (geofenceId) {
      const fence: any = await resolveQuery(
        this.geofences.findOne({
          _id: geofenceId,
          companyId: user.companyId,
          active: true,
        }),
      );
      if (!fence) {
        throw new BadRequestException({
          code: 'EQUIPMENT_GEOFENCE_NOT_FOUND',
          message: 'Active geofence not found for this tenant',
          geofenceId,
        });
      }
      geofence = normalizeGeofenceSnapshot(fence);
    }
    const projectSiteId =
      cleanId(dto.projectSiteId || booking.projectSiteId) || undefined;
    let startLocation: { lat: number; lng: number } | undefined;
    const pings: any[] = [];
    if (dto.location) {
      startLocation = normalizeCoordinates(dto.location);
      pings.push(
        normalizeShiftPing(
          {
            ...dto.location,
            at: now.toISOString(),
            moving: dto.location.moving ?? false,
            engineOn: dto.location.engineOn ?? true,
            source: 'start',
          },
          { defaultAt: now, source: 'start' },
        ),
      );
    }
    const idleThresholdMinutes = resolveEquipmentIdleThresholdMinutes(env);
    const toleranceHours = resolveEquipmentHourMismatchToleranceHours(env);
    const activity = computeShiftActivity({
      pings,
      geofence,
      startedAt: now,
      idleThresholdMinutes,
      now,
    });
    const shiftId = `eshift_${now.getTime().toString(36)}_${randomBytes(4).toString('hex')}`;
    const shiftLog = [
      {
        at: now,
        type: 'shift_started',
        source: 'system',
        note: 'Shift started',
        hourMeterReading: startReading,
      },
    ];
    const notes =
      dto.notes !== undefined && dto.notes !== null
        ? String(dto.notes).trim().slice(0, 2000) || undefined
        : undefined;
    const created: any = await this.shifts.create({
      shiftId,
      companyId: user.companyId,
      branchId: booking.branchId,
      bookingId: String(booking._id),
      bookingNumber: booking.bookingNumber,
      vehicleId,
      assetClass,
      ...(projectSiteId ? { projectSiteId } : {}),
      status: 'open',
      operator,
      attachment,
      hourMeter: {
        startReading,
        startPhoto,
        toleranceHours,
      },
      ...(geofence ? { geofence } : {}),
      startedAt: now,
      startedBy: String(user.sub || 'staff'),
      ...(startLocation ? { startLocation } : {}),
      pings,
      activity,
      shiftLog,
      ...(notes ? { notes } : {}),
    });
    const shift = plain(created);
    await this.writeAudit({
      companyId: user.companyId,
      branchId: booking.branchId,
      actorId: user.sub,
      action: 'equipment.shift.started',
      entity: 'equipmentShift',
      entityId: shiftId,
      after: {
        shiftId,
        bookingId: String(booking._id),
        vehicleId,
        assetClass,
        hourMeterStartReading: startReading,
        operatorName: operator.name,
        attachmentName: attachment.name,
        geofenceId: geofence?.geofenceId ?? null,
        startPhotoRef: startPhoto.fileRef,
      },
    });
    return shift;
  }

  async recordPing(
    user: AuthUser,
    id: string,
    dto: ShiftPingInput,
    options: EquipmentShiftOptions = {},
  ) {
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const shift = await this.loadShift(user, id);
    this.assertOpen(shift);
    const startedAt = new Date(shift.startedAt);
    const ping = normalizeShiftPing(dto, { defaultAt: now, source: 'operator' });
    if (ping.at.getTime() < startedAt.getTime()) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PING_BEFORE_START',
        message: 'Shift ping cannot be before the shift started',
        startedAt: startedAt.toISOString(),
        at: ping.at.toISOString(),
      });
    }
    if (ping.at.getTime() > now.getTime() + 5 * 60_000) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PING_INVALID',
        message: 'Shift ping timestamp cannot be in the future',
      });
    }
    const pings = [...(Array.isArray(shift.pings) ? shift.pings : []), ping].sort(
      (a: any, b: any) => new Date(a.at).getTime() - new Date(b.at).getTime(),
    );
    if (pings.length > EQUIPMENT_SHIFT_MAX_PINGS) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PING_LIMIT_EXCEEDED',
        message: `A shift can store at most ${EQUIPMENT_SHIFT_MAX_PINGS} pings`,
      });
    }
    const activity = computeShiftActivity({
      pings,
      geofence: shift.geofence,
      startedAt,
      idleThresholdMinutes: resolveEquipmentIdleThresholdMinutes(env),
      now,
    });
    const updated = await resolveQuery(
      this.shifts.findOneAndUpdate(
        { companyId: user.companyId, shiftId: shift.shiftId, status: 'open' },
        { $set: { pings, activity } },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'EQUIPMENT_SHIFT_ALREADY_CLOSED',
        message: 'Equipment shift is no longer open',
        shiftId: shift.shiftId,
      });
    }
    return plain(updated);
  }

  async appendLog(
    user: AuthUser,
    id: string,
    dto: ShiftLogInput,
    options: EquipmentShiftOptions = {},
  ) {
    const now = validNow(options.now);
    const shift = await this.loadShift(user, id);
    this.assertOpen(shift);
    const entry = normalizeShiftLogEntry(dto, {
      defaultAt: now,
      startedAt: new Date(shift.startedAt),
      recordedBy: String(user.sub || 'staff'),
    });
    if ((entry.at as Date).getTime() > now.getTime() + 5 * 60_000) {
      throw new BadRequestException({
        code: 'EQUIPMENT_SHIFT_LOG_INVALID',
        message: 'Shift log entry timestamp cannot be in the future',
      });
    }
    const shiftLog = [...(Array.isArray(shift.shiftLog) ? shift.shiftLog : []), entry];
    const updated = await resolveQuery(
      this.shifts.findOneAndUpdate(
        { companyId: user.companyId, shiftId: shift.shiftId, status: 'open' },
        { $set: { shiftLog } },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'EQUIPMENT_SHIFT_ALREADY_CLOSED',
        message: 'Equipment shift is no longer open',
        shiftId: shift.shiftId,
      });
    }
    await this.writeAudit({
      companyId: user.companyId,
      branchId: shift.branchId,
      actorId: user.sub,
      action: 'equipment.shift.log_appended',
      entity: 'equipmentShift',
      entityId: shift.shiftId,
      after: {
        type: entry.type,
        at: (entry.at as Date).toISOString(),
        hours: entry.hours ?? null,
        entriesCount: shiftLog.length,
      },
    });
    return {
      success: true,
      shiftId: shift.shiftId,
      entry,
      entriesCount: shiftLog.length,
    };
  }

  async endShift(
    user: AuthUser,
    id: string,
    dto: EndEquipmentShiftInput,
    options: EquipmentShiftOptions = {},
  ) {
    if (!dto || typeof dto !== 'object') {
      throw new BadRequestException({
        code: 'EQUIPMENT_HOUR_METER_READING_INVALID',
        message: 'Equipment shift end payload is required',
      });
    }
    const now = validNow(options.now);
    const env = options.env ?? process.env;
    const shift = await this.loadShift(user, id);
    this.assertOpen(shift);
    const startedAt = new Date(shift.startedAt);
    if (!Number.isFinite(startedAt.getTime()) || now.getTime() < startedAt.getTime()) {
      throw new BadRequestException({
        code: 'EQUIPMENT_SHIFT_TIME_INVALID',
        message: 'Shift end time cannot be before start time',
      });
    }
    const startReading = parseHourMeterReading(shift.hourMeter?.startReading, 'start');
    const endReading = parseHourMeterReading(dto.hourMeterEndReading, 'end');
    const endPhoto = normalizeHourMeterPhoto(dto.hourMeterEndPhoto, 'end');
    const toleranceHours = resolveEquipmentHourMismatchToleranceHours(env);
    const idleThresholdMinutes = resolveEquipmentIdleThresholdMinutes(env);

    const pings = [...(Array.isArray(shift.pings) ? shift.pings : [])];
    let endLocation: { lat: number; lng: number } | undefined;
    if (dto.location) {
      endLocation = normalizeCoordinates(dto.location);
      pings.push(
        normalizeShiftPing(
          {
            ...dto.location,
            at: now.toISOString(),
            moving: dto.location.moving ?? false,
            engineOn: dto.location.engineOn ?? false,
            source: 'end',
          },
          { defaultAt: now, source: 'end' },
        ),
      );
      pings.sort((a: any, b: any) => new Date(a.at).getTime() - new Date(b.at).getTime());
    }
    if (pings.length > EQUIPMENT_SHIFT_MAX_PINGS) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PING_LIMIT_EXCEEDED',
        message: `A shift can store at most ${EQUIPMENT_SHIFT_MAX_PINGS} pings`,
      });
    }
    const activity = computeShiftActivity({
      pings,
      geofence: shift.geofence,
      startedAt,
      endedAt: now,
      idleThresholdMinutes,
      now,
    });
    const meter = computeHourMeterSummary({
      startReading,
      endReading,
      startedAt,
      endedAt: now,
      startPhoto: shift.hourMeter?.startPhoto,
      endPhoto,
      toleranceHours,
    });

    const rawEntries = Array.isArray(dto.logEntries) ? dto.logEntries : [];
    if (rawEntries.length > 200) {
      throw new BadRequestException({
        code: 'EQUIPMENT_SHIFT_LOG_INVALID',
        message: 'At most 200 shift log entries can be added at shift end',
      });
    }
    const operatorEntries = rawEntries.map((raw) =>
      normalizeShiftLogEntry(raw, {
        defaultAt: now,
        startedAt,
        endedAt: now,
        recordedBy: String(user.sub || 'staff'),
      }),
    );
    const endNotes =
      dto.endNotes !== undefined && dto.endNotes !== null
        ? String(dto.endNotes).trim().slice(0, 1000) || undefined
        : undefined;
    const shiftLog = [
      ...(Array.isArray(shift.shiftLog) ? shift.shiftLog : []),
      ...operatorEntries,
      {
        at: now,
        type: 'shift_ended',
        source: 'system',
        note: endNotes || 'Shift ended',
        hourMeterReading: endReading,
      },
    ];
    const hourMeter = {
      ...(shift.hourMeter || {}),
      ...meter,
    };
    const closing = {
      ...shift,
      status: 'completed',
      endedAt: now,
      endedBy: String(user.sub || 'staff'),
      pings,
      activity,
      shiftLog,
      hourMeter,
      ...(endLocation ? { endLocation } : {}),
      ...(endNotes ? { endNotes } : {}),
    };
    const bundle = buildEquipmentShiftEvidenceBundle(closing, {
      generatedAt: now,
      env,
    });
    const updated = await resolveQuery(
      this.shifts.findOneAndUpdate(
        { companyId: user.companyId, shiftId: shift.shiftId, status: 'open' },
        {
          $set: {
            status: 'completed',
            endedAt: now,
            endedBy: closing.endedBy,
            pings,
            activity,
            shiftLog,
            hourMeter,
            ...(endLocation ? { endLocation } : {}),
            ...(endNotes ? { endNotes } : {}),
            evidenceBundleId: bundle.bundleId,
            evidenceBundleHash: bundle.integrity.contentHash,
            bundleGeneratedAt: now,
          },
        },
        { new: true },
      ),
    );
    if (!updated) {
      throw new ConflictException({
        code: 'EQUIPMENT_SHIFT_ALREADY_CLOSED',
        message: 'Equipment shift was already closed',
        shiftId: shift.shiftId,
      });
    }
    if (shift.vehicleId) {
      const vehicle: any = await resolveQuery(
        this.vehicles.findOne({
          _id: shift.vehicleId,
          companyId: user.companyId,
        }),
      );
      const currentHours = Number(vehicle?.engineHours ?? 0);
      if (!vehicle || !Number.isFinite(currentHours) || endReading > currentHours) {
        await this.vehicles.updateOne(
          { _id: shift.vehicleId, companyId: user.companyId },
          { $set: { engineHours: endReading } },
        );
      }
    }
    await this.writeAudit({
      companyId: user.companyId,
      branchId: shift.branchId,
      actorId: user.sub,
      action: 'equipment.shift.ended',
      entity: 'equipmentShift',
      entityId: shift.shiftId,
      after: {
        shiftId: shift.shiftId,
        bookingId: shift.bookingId,
        hourMeterStartReading: meter.startReading,
        hourMeterEndReading: meter.endReading,
        hoursUsed: meter.hoursUsed,
        elapsedHours: meter.elapsedHours,
        idleSeconds: activity.idleSeconds,
        waitingSeconds: activity.waitingSeconds,
        idleThresholdExceeded: activity.idleThresholdExceeded,
        endPhotoRef: endPhoto.fileRef,
        evidenceBundleId: bundle.bundleId,
        evidenceBundleHash: bundle.integrity.contentHash,
      },
    });
    return plain(updated);
  }

  async getShift(user: AuthUser, id: string) {
    const shift = await this.loadShift(user, id);
    return shift;
  }

  async listShifts(user: AuthUser, query: Record<string, any> = {}) {
    const filter: Record<string, any> = { companyId: user.companyId };
    if (query.bookingId) filter.bookingId = cleanId(query.bookingId);
    if (query.vehicleId) filter.vehicleId = cleanId(query.vehicleId);
    if (query.status) filter.status = String(query.status).trim();
    if (query.branchId && query.branchId !== 'all') {
      assertResourceBranch(user, String(query.branchId));
      filter.branchId = String(query.branchId);
    }
    const rows: any[] = await resolveQuery(
      this.shifts.find(filter).sort({ startedAt: -1 }).limit(200),
    );
    return (rows || []).map(plain);
  }

  async getEvidenceBundle(
    user: AuthUser,
    id: string,
    options: EquipmentShiftOptions = {},
  ) {
    const shift = await this.loadShift(user, id);
    const env = options.env ?? process.env;
    const generatedAt = shift.bundleGeneratedAt
      ? new Date(shift.bundleGeneratedAt)
      : validNow(options.now);
    return buildEquipmentShiftEvidenceBundle(shift, { generatedAt, env });
  }

  async uploadHourMeterPhoto(file: Express.Multer.File | undefined, companyId?: string) {
    if (!this.storage) {
      throw new ServiceUnavailableException({
        code: 'EQUIPMENT_STORAGE_UNAVAILABLE',
        message: 'Proof media storage is not available',
      });
    }
    if (!file?.buffer || !file.buffer.length) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PHOTO_INVALID',
        message: 'No hour-meter photo file provided',
      });
    }
    const mime = String(file.mimetype || '').toLowerCase();
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mime)) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PHOTO_INVALID',
        message: 'Only JPEG, PNG or WebP photos are accepted',
      });
    }
    const size = Number(file.size ?? file.buffer.length);
    if (
      !Number.isFinite(size) ||
      size <= 0 ||
      size > 8 * 1024 * 1024 ||
      file.buffer.length > 8 * 1024 * 1024
    ) {
      throw new BadRequestException({
        code: 'EQUIPMENT_PHOTO_TOO_LARGE',
        message: 'Photo must be 8 MB or smaller',
      });
    }
    try {
      assertMagicBytes(file.buffer, mime);
    } catch {
      throw new BadRequestException({
        code: 'EQUIPMENT_PHOTO_INVALID',
        message: 'Photo content does not match its declared image type',
      });
    }
    const imageHash = sha256Hex(file.buffer);
    const ext = mime === 'image/png' ? 'png' : mime === 'image/webp' ? 'webp' : 'jpg';
    let stored: any;
    try {
      stored = await this.storage.savePrivate(
        file.buffer,
        `hour-meter.${ext}`,
        mime,
        'handover',
        7 * 24 * 3600,
        companyId,
      );
    } catch (error: any) {
      this.logger.warn(`hour-meter photo storage write failed: ${error?.message || error}`);
      throw new ServiceUnavailableException({
        code: 'EQUIPMENT_STORAGE_UNAVAILABLE',
        message: 'Hour-meter photo storage is temporarily unavailable; please retry',
      });
    }
    const fileName =
      Array.from(String(file.originalname || `hour-meter.${ext}`))
        .filter((char) => {
          const code = char.charCodeAt(0);
          return code > 0x1f && code !== 0x7f && char !== '"';
        })
        .join('')
        .slice(0, 160) || `hour-meter.${ext}`;
    return {
      fileRef: stored.fileRef,
      url: stored.url,
      mimeType: mime,
      sizeBytes: file.buffer.length,
      fileName,
      imageHash,
      capturedAt: new Date().toISOString(),
      uploadedAt: new Date().toISOString(),
    };
  }
}
