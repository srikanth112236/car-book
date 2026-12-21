import { BadRequestException } from '@nestjs/common';

/**
 * Minimal passenger ride preference profile (Phase 6.5). Values are stored for
 * later use only; they are not read by quote, dispatch, pricing or matching
 * code yet.
 */

export const RIDE_PREFERENCE_TAGS = ['quiet', 'ac', 'extra_luggage'] as const;
export type RidePreferenceTag = (typeof RIDE_PREFERENCE_TAGS)[number];

export const RIDE_PREFERENCES_DISCLOSURE =
  'Preferences are stored for later; they are not applied to ride matching, pricing or dispatch yet.';

export interface RidePreferenceFlags {
  quietRide: boolean;
  acPreferred: boolean;
  extraLuggage: boolean;
  tags: RidePreferenceTag[];
}

export function defaultRidePreferences(): RidePreferenceFlags {
  return { quietRide: false, acPreferred: false, extraLuggage: false, tags: [] };
}

export function deriveRidePreferenceTags(flags: {
  quietRide?: boolean;
  acPreferred?: boolean;
  extraLuggage?: boolean;
}): RidePreferenceTag[] {
  const tags: RidePreferenceTag[] = [];
  if (flags.quietRide === true) tags.push('quiet');
  if (flags.acPreferred === true) tags.push('ac');
  if (flags.extraLuggage === true) tags.push('extra_luggage');
  return tags;
}

function optionalBoolean(value: unknown, label: string): boolean | undefined {
  if (value === undefined || value === null) return undefined;
  if (typeof value !== 'boolean') throw new BadRequestException(`${label} must be a boolean`);
  return value;
}

export function normalizeRidePreferenceTags(input: unknown): RidePreferenceTag[] | undefined {
  if (input === undefined || input === null) return undefined;
  if (!Array.isArray(input)) throw new BadRequestException('tags must be an array');
  if (input.length > RIDE_PREFERENCE_TAGS.length) {
    throw new BadRequestException('tags must contain at most 3 entries');
  }
  const out: RidePreferenceTag[] = [];
  for (const raw of input) {
    const tag = String(raw ?? '').trim().toLowerCase();
    if (!(RIDE_PREFERENCE_TAGS as readonly string[]).includes(tag)) {
      throw new BadRequestException(`tags entries must be one of ${RIDE_PREFERENCE_TAGS.join(', ')}`);
    }
    if (!out.includes(tag as RidePreferenceTag)) out.push(tag as RidePreferenceTag);
  }
  return RIDE_PREFERENCE_TAGS.filter((tag) => out.includes(tag));
}

export function normalizeRidePreferencesUpdate(
  current: RidePreferenceFlags | null | undefined,
  dto: Record<string, any> | null | undefined,
): RidePreferenceFlags {
  if (!dto || typeof dto !== 'object' || Array.isArray(dto)) {
    throw new BadRequestException('Preferences update body is required');
  }
  const quiet = optionalBoolean(dto.quietRide, 'quietRide');
  const ac = optionalBoolean(dto.acPreferred, 'acPreferred');
  const luggage = optionalBoolean(dto.extraLuggage, 'extraLuggage');
  const tags = normalizeRidePreferenceTags(dto.tags);
  if (quiet === undefined && ac === undefined && luggage === undefined && tags === undefined) {
    throw new BadRequestException('At least one preference field is required');
  }
  const base = current
    ? {
        quietRide: current.quietRide === true,
        acPreferred: current.acPreferred === true,
        extraLuggage: current.extraLuggage === true,
      }
    : { quietRide: false, acPreferred: false, extraLuggage: false };
  let flags = { ...base };
  if (tags !== undefined) {
    flags = {
      quietRide: tags.includes('quiet'),
      acPreferred: tags.includes('ac'),
      extraLuggage: tags.includes('extra_luggage'),
    };
  }
  if (quiet !== undefined) flags.quietRide = quiet;
  if (ac !== undefined) flags.acPreferred = ac;
  if (luggage !== undefined) flags.extraLuggage = luggage;
  return {
    ...flags,
    tags: deriveRidePreferenceTags(flags),
  };
}
