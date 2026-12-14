import {
  bookingsApi,
  isTransientUploadError,
  uploadInspectionPhoto,
  uploadInspectionPhotoBlob,
  uploadInspectionVideo,
  uploadInspectionVideoBlob,
} from '@/features/bookings/api/bookings.api';
import { clearHandoverMedia, resolveActiveScope } from '@/shared/lib/handover-db';
import {
  isLocalMediaUrl,
  listQueuedInspections,
  mediaUrlToBlob,
  removeQueuedInspection,
  updateQueuedInspection,
  type QueuedInspection,
} from '@/shared/lib/offline-queue';

export type OfflineSyncResult = {
  synced: number;
  merged: number;
  failed: number;
  remaining: number;
  firstError?: string;
};

type MergePlan =
  | { action: 'submit' }
  | {
      action: 'merge';
      inspectionId: string;
      fields?: {
        checklist?: Record<string, any>;
        notes?: string;
        odometer?: number;
        fuelLevel?: number;
      };
    }
  | { action: 'conflict'; reason: string };

const IGNORED_CHECKLIST_KEYS = new Set([
  'photoRefs',
  'videoRef',
  'qrVerifiedAt',
  'qrPurpose',
  'scannedAt',
  'odometer',
  'odometerKm',
  'fuelLevel',
  'fuelLevelPct',
]);

function readableField(field: string) {
  return field.replace(/^checklist\./, '').replace(/([A-Z])/g, ' $1').replace(/^./, (c) => c.toUpperCase());
}

/**
 * Decide whether a queued handover can be submitted or merged into a record
 * that is already waiting for approval. Differences in readings, notes or
 * checklist answers are never auto-merged; only extra evidence is.
 */
async function planServerMerge(entry: QueuedInspection): Promise<MergePlan> {
  const booking: any = await bookingsApi.get(entry.bookingId);
  const handover =
    entry.type === 'pickup' ? booking?.pickupHandover : booking?.returnHandover;
  const status = String(handover?.status || '');
  if (!handover || status === 'rejected' || !status) return { action: 'submit' };
  if (status !== 'submitted') {
    return {
      action: 'conflict',
      reason:
        status === 'approved' || status === 'recorded_legacy'
          ? `The server already has an approved ${entry.type} handover. Saved evidence cannot be merged into an approved record.`
          : `The server already has a ${entry.type} handover with status "${status}". Review it before retrying.`,
    };
  }

  const inspections = await bookingsApi.listInspections(entry.bookingId);
  const inspection: any =
    inspections.find((row) => String(row?._id) === String(handover.inspectionId)) ||
    inspections.find((row) => row?.type === entry.type && row?.status === 'submitted');
  if (!inspection) {
    return {
      action: 'conflict',
      reason: `The submitted ${entry.type} handover could not be loaded for a safe merge. Open the booking and review it before retrying.`,
    };
  }

  const conflicts: string[] = [];
  const additiveChecklist: Record<string, any> = {};
  const additiveFields: {
    checklist?: Record<string, any>;
    notes?: string;
    odometer?: number;
    fuelLevel?: number;
  } = {};
  const local = entry.payload;
  const serverChecklist = inspection.checklist || {};
  const blank = (value: any) => value === undefined || value === null || value === '';
  for (const [key, value] of Object.entries(local.checklist || {})) {
    if (IGNORED_CHECKLIST_KEYS.has(key)) continue;
    const serverValue = serverChecklist[key];
    if (blank(value)) continue;
    if (blank(serverValue)) {
      additiveChecklist[key] = value;
      continue;
    }
    if (JSON.stringify(value) !== JSON.stringify(serverValue)) {
      conflicts.push(readableField(`checklist.${key}`));
    }
  }
  if (local.odometer != null) {
    if (inspection.odometer == null) additiveFields.odometer = Number(local.odometer);
    else if (Number(local.odometer) !== Number(inspection.odometer)) conflicts.push('Meter reading');
  }
  if (local.fuelLevel != null) {
    if (inspection.fuelLevel == null) additiveFields.fuelLevel = Number(local.fuelLevel);
    else if (Number(local.fuelLevel) !== Number(inspection.fuelLevel)) {
      conflicts.push('Fuel or charge level');
    }
  }
  if (String(local.notes || '').trim()) {
    const serverNotes = String(inspection.notes || handover.notes || '').trim();
    if (!serverNotes) additiveFields.notes = String(local.notes || '').trim();
    else if (String(local.notes || '').trim() !== serverNotes) conflicts.push('Notes');
  }

  if (conflicts.length) {
    return {
      action: 'conflict',
      reason: `The submitted ${entry.type} handover has different ${[...new Set(conflicts)].join(', ')}. Review the booking before retrying; evidence will not overwrite the approved values.`,
    };
  }
  return {
    action: 'merge',
    inspectionId: String(inspection._id),
    fields: {
      ...(Object.keys(additiveChecklist).length ? { checklist: additiveChecklist } : {}),
      ...(additiveFields.notes ? { notes: additiveFields.notes } : {}),
      ...(additiveFields.odometer != null ? { odometer: additiveFields.odometer } : {}),
      ...(additiveFields.fuelLevel != null ? { fuelLevel: additiveFields.fuelLevel } : {}),
    },
  };
}

async function submitQueued(entry: QueuedInspection): Promise<{ merged: boolean }> {
  const plan = await planServerMerge(entry);
  if (plan.action === 'conflict') throw new Error(plan.reason);

  const photoRefs = [...(entry.payload.photoRefs || [])];
  for (const blob of entry.payload.photoBlobs || []) {
    const uploaded = await uploadPhotoBlob(blob);
    if (uploaded) photoRefs.push(uploaded);
  }
  for (const dataUrl of entry.payload.photoDataUrls || []) {
    const uploaded = await uploadPhoto(dataUrl);
    if (uploaded) photoRefs.push(uploaded);
  }

  let videoRef = entry.payload.videoRef;
  if (entry.payload.videoBlob) {
    const uploaded = await uploadVideoBlob(entry.payload.videoBlob);
    if (uploaded) videoRef = uploaded;
  } else if (entry.payload.videoDataUrl) {
    const uploaded = await uploadVideo(entry.payload.videoDataUrl);
    if (uploaded) videoRef = uploaded;
  }

  const mergeEvidence = async (inspectionId: string, fields?: Record<string, any>) => {
    const merged = await bookingsApi.mergeInspectionEvidence(inspectionId, {
      photoRefs,
      videoRef,
      sourceQueueKey: entry.key,
      fields,
    });
    return { merged: Boolean(merged?.merged) };
  };

  if (plan.action === 'merge') {
    return mergeEvidence(plan.inspectionId, plan.fields);
  }

  const handoverData = {
    ...(entry.payload.checklist || {}),
    odometer: entry.payload.odometer,
    fuelLevel: entry.payload.fuelLevel,
    meterReading: entry.payload.meterReading,
    meterUnit: entry.payload.meterUnit,
    notes: entry.payload.notes,
    videoRef,
    photoRefs,
    qrVerifiedAt: entry.payload.qrVerifiedAt,
    qrPurpose: entry.payload.qrPurpose,
    scannedAt: entry.payload.scannedAt || new Date().toISOString(),
  };

  try {
    await bookingsApi.submitInspection({
      bookingId: entry.bookingId,
      type: entry.type,
      checklist: handoverData,
      media: {},
      signatures: {},
      odometer: entry.payload.odometer,
      fuelLevel: entry.payload.fuelLevel,
      notes: entry.payload.notes,
    });
    return { merged: false };
  } catch (error: any) {
    const alreadyRecorded = /already recorded|cannot be replaced/i.test(String(error?.message || ''));
    if (!alreadyRecorded) throw error;
    // Another device submitted while this queue was uploading. Re-check and
    // merge only additive evidence; conflicting values stay queued for review.
    const replan = await planServerMerge(entry);
    if (replan.action === 'merge') return mergeEvidence(replan.inspectionId, replan.fields);
    if (replan.action === 'conflict') throw new Error(replan.reason);
    throw error;
  }
}

async function uploadPhoto(dataUrl: string): Promise<string | undefined> {
  if (isLocalMediaUrl(dataUrl) && dataUrl.startsWith('blob:')) {
    const blob = await mediaUrlToBlob(dataUrl);
    return uploadPhotoBlob(blob);
  }
  const uploaded = await uploadInspectionPhoto(dataUrl);
  if (!uploaded?.fileRef) throw new Error('A queued photo could not be uploaded.');
  return uploaded.fileRef;
}

async function uploadPhotoBlob(blob: Blob): Promise<string | undefined> {
  const ext = blob.type.includes('png') ? 'png' : blob.type.includes('webp') ? 'webp' : 'jpg';
  const uploaded = await uploadInspectionPhotoBlob(blob, `inspection-${Date.now()}.${ext}`);
  if (!uploaded?.fileRef) throw new Error('A queued photo could not be uploaded.');
  return uploaded.fileRef;
}

async function uploadVideo(dataUrl: string): Promise<string | undefined> {
  if (isLocalMediaUrl(dataUrl) && dataUrl.startsWith('blob:')) {
    const blob = await mediaUrlToBlob(dataUrl);
    return uploadVideoBlob(blob);
  }
  const uploaded = await uploadInspectionVideo(dataUrl);
  if (!uploaded?.fileRef) throw new Error('A queued video could not be uploaded.');
  return uploaded.fileRef;
}

async function uploadVideoBlob(blob: Blob): Promise<string | undefined> {
  const ext = blob.type.includes('webm') ? 'webm' : blob.type.includes('quicktime') ? 'mov' : 'mp4';
  const uploaded = await uploadInspectionVideoBlob(blob, `inspection-${Date.now()}.${ext}`);
  if (!uploaded?.fileRef) throw new Error('A queued video could not be uploaded.');
  return uploaded.fileRef;
}

/**
 * Push handovers saved on this device back to the server. Stops on the first
 * transport failure so a spotty connection does not burn through retries.
 * Server-side validation failures stay queued with their message visible.
 */
export async function flushQueuedInspections(): Promise<OfflineSyncResult> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    const active = resolveActiveScope();
    const remaining = await listQueuedInspections(active.companyId, active.userId);
    return { synced: 0, merged: 0, failed: 0, remaining: remaining.length, firstError: 'You are offline.' };
  }

  const locks = (navigator as any)?.locks;
  if (locks?.request) {
    return locks.request(
      'wh-inspection-sync',
      { ifAvailable: true },
      async (lock: any) => {
        if (!lock) {
          const active = resolveActiveScope();
          const remaining = await listQueuedInspections(active.companyId, active.userId);
          return { synced: 0, merged: 0, failed: 0, remaining: remaining.length, firstError: 'Another tab is syncing.' };
        }
        return runQueue();
      },
    );
  }

  const leaseKey = 'wh-offline-sync-lease';
  try {
    const lease = Number(localStorage.getItem(leaseKey) || 0);
    if (lease > Date.now()) {
      const active = resolveActiveScope();
      const remaining = await listQueuedInspections(active.companyId, active.userId);
      return { synced: 0, merged: 0, failed: 0, remaining: remaining.length, firstError: 'Another tab is syncing.' };
    }
    localStorage.setItem(leaseKey, String(Date.now() + 60_000));
  } catch {
    /* storage unavailable */
  }
  try {
    return await runQueue();
  } finally {
    try {
      localStorage.removeItem(leaseKey);
    } catch {
      /* ignore */
    }
  }
}

async function runQueue(): Promise<OfflineSyncResult> {
  const active = resolveActiveScope();
  const entries = await listQueuedInspections(active.companyId, active.userId);
  let synced = 0;
  let merged = 0;
  let failed = 0;
  let firstError: string | undefined;
  let transportStopped = false;

  for (const entry of entries) {
    try {
      const result = await submitQueued(entry);
      await removeQueuedInspection(entry.key);
      await clearHandoverMedia(`wh-handover-${entry.type}-${entry.bookingId}`);
      await clearHandoverMedia(`wh-handover-${entry.type}-video-${entry.bookingId}`);
      synced += 1;
      if (result.merged) merged += 1;
    } catch (err: any) {
      const message = String(err?.message || 'The handover could not be synced.');
      firstError = firstError || message;
      await updateQueuedInspection(entry.key, {
        attempts: (entry.attempts || 0) + 1,
        lastError: message.slice(0, 500),
        lastAttemptAt: new Date().toISOString(),
      });
      if (isTransientUploadError(err)) {
        transportStopped = true;
        break;
      }
      failed += 1;
    }
  }

  const remaining = await listQueuedInspections(active.companyId, active.userId);
  return {
    synced,
    merged,
    failed,
    remaining: remaining.length,
    firstError: transportStopped && !firstError ? 'Saved on this device. It will retry when you are online.' : firstError,
  };
}
