import {
  Body,
  Controller,
  Get,
  HttpCode,
  Logger,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Public } from '../../common/decorators/auth.decorators';

interface CachedValue<T> {
  expiresAt: number;
  value: T;
}

const AUTOCOMPLETE_TTL_MS = 60_000;
const DETAILS_TTL_MS = 5 * 60_000;
const GOOGLE_TIMEOUT_MS = 4_000;

/**
 * Public Google Places API (New) proxy for Kwiqdo mobile apps.
 * Keeps GOOGLE_MAPS_API_KEY strictly server-side, caches responses,
 * applies India region bias, and supports Places session tokens.
 *
 * When GOOGLE_MAPS_API_KEY is unset, returns `{ provider: 'unconfigured' }`
 * so mobile clients fall back cleanly without errors.
 */
@ApiTags('rides-public')
@Controller('public/rides/places')
export class RidePlacesController {
  private readonly logger = new Logger(RidePlacesController.name);
  private readonly autocompleteCache = new Map<string, CachedValue<any>>();
  private readonly detailsCache = new Map<string, CachedValue<any>>();

  private getApiKey(): string {
    return String(
      process.env.GOOGLE_MAPS_API_KEY ||
        process.env.GOOGLE_PLACES_API_KEY ||
        '',
    ).trim();
  }

  private getCached<T>(map: Map<string, CachedValue<T>>, key: string): T | null {
    const entry = map.get(key);
    if (!entry) return null;
    if (entry.expiresAt <= Date.now()) {
      map.delete(key);
      return null;
    }
    return entry.value;
  }

  private setCached<T>(
    map: Map<string, CachedValue<T>>,
    key: string,
    value: T,
    ttlMs: number,
  ): void {
    if (map.size > 500) {
      const oldestKey = map.keys().next().value;
      if (oldestKey) map.delete(oldestKey);
    }
    map.set(key, { expiresAt: Date.now() + ttlMs, value });
  }

  @Public()
  @Throttle({ default: { limit: 120, ttl: 60000 } })
  @Post('autocomplete')
  @HttpCode(200)
  async autocomplete(
    @Body()
    body: {
      input?: string;
      lat?: number;
      lng?: number;
      sessionToken?: string;
    },
  ) {
    const key = this.getApiKey();
    const input = String(body?.input || '').trim();
    const startedAt = Date.now();
    if (!key) {
      this.logger.warn(`[PLACES_AUTO] q="${input}" provider=unconfigured (GOOGLE_MAPS_API_KEY missing)`);
      return { provider: 'unconfigured', suggestions: [] };
    }

    if (input.length < 2) {
      return { provider: 'google', suggestions: [] };
    }

    const lat = Number(body?.lat);
    const lng = Number(body?.lng);
    const hasBias = Number.isFinite(lat) && Number.isFinite(lng);
    const cacheKey = `${input.toLowerCase()}|${hasBias ? `${lat.toFixed(2)},${lng.toFixed(2)}` : 'in'}`;
    const cached = this.getCached(this.autocompleteCache, cacheKey);
    if (cached) {
      this.logger.log(`[PLACES_AUTO] q="${input}" CACHE_HIT count=${cached.suggestions?.length ?? 0}`);
      return cached;
    }

    const payload: Record<string, any> = {
      input,
      includedRegionCodes: ['in'],
      languageCode: 'en',
      ...(body?.sessionToken ? { sessionToken: String(body.sessionToken).trim() } : {}),
    };
    if (hasBias) {
      payload.locationBias = {
        circle: {
          center: { latitude: lat, longitude: lng },
          radius: 50000,
        },
      };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);
    try {
      const res = await fetch(
        'https://places.googleapis.com/v1/places:autocomplete',
        {
          method: 'POST',
          signal: controller.signal,
          headers: {
            'Content-Type': 'application/json',
            'X-Goog-Api-Key': key,
          },
          body: JSON.stringify(payload),
        },
      );
      if (!res.ok) {
        const errBody = await res.text().catch(() => '');
        this.logger.warn(
          `[PLACES_AUTO] q="${input}" provider=google_error status=${res.status} ms=${Date.now() - startedAt} body=${errBody.slice(0, 180)}`,
        );
        return { provider: 'google_error', status: res.status, suggestions: [] };
      }
      const data = (await res.json()) as {
        suggestions?: Array<{
          placePrediction?: {
            placeId?: string;
            text?: { text?: string };
            structuredFormat?: {
              mainText?: { text?: string };
              secondaryText?: { text?: string };
            };
            distanceMeters?: number;
          };
        }>;
      };

      const suggestions = (data.suggestions ?? [])
        .map((s) => s.placePrediction)
        .filter((p): p is NonNullable<typeof p> => Boolean(p?.placeId))
        .slice(0, 10)
        .map((p) => ({
          id: `gp-${p.placeId}`,
          placeId: p.placeId,
          title:
            p.structuredFormat?.mainText?.text ||
            p.text?.text ||
            'Selected place',
          subtitle:
            p.structuredFormat?.secondaryText?.text ||
            p.text?.text ||
            'India',
          ...(typeof p.distanceMeters === 'number'
            ? { distanceKm: p.distanceMeters / 1000 }
            : {}),
        }));

      const result = { provider: 'google', suggestions };
      this.logger.log(
        `[PLACES_AUTO] q="${input}" provider=google count=${suggestions.length} ms=${Date.now() - startedAt}`,
      );
      this.setCached(this.autocompleteCache, cacheKey, result, AUTOCOMPLETE_TTL_MS);
      return result;
    } catch (err: any) {
      this.logger.warn(
        `[PLACES_AUTO] q="${input}" provider=google_timeout ms=${Date.now() - startedAt} err=${err?.message || err}`,
      );
      return { provider: 'google_timeout', suggestions: [] };
    } finally {
      clearTimeout(timer);
    }
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get('reverse')
  async reverse(
    @Query('lat') latRaw?: string,
    @Query('lng') lngRaw?: string,
  ) {
    const key = this.getApiKey();
    if (!key) return { provider: 'unconfigured' };
    const lat = Number(latRaw);
    const lng = Number(lngRaw);
    if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
      return { provider: 'invalid_coords' };
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);
    try {
      const res = await fetch(
        `https://maps.googleapis.com/maps/api/geocode/json?latlng=${lat},${lng}&key=${encodeURIComponent(key)}`,
        { signal: controller.signal },
      );
      if (!res.ok) return { provider: 'google_error' };
      const data = (await res.json()) as {
        results?: Array<{
          formatted_address?: string;
          address_components?: Array<{ long_name?: string; types?: string[] }>;
        }>;
      };
      const first = data.results?.[0];
      if (!first) return { provider: 'google_empty' };
      const parts = (first.formatted_address || '')
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
      return {
        provider: 'google',
        title: parts[0] || 'Pinned location',
        subtitle: parts.slice(1).join(', ') || first.formatted_address || '',
      };
    } catch {
      return { provider: 'google_timeout' };
    } finally {
      clearTimeout(timer);
    }
  }

  @Public()
  @Throttle({ default: { limit: 60, ttl: 60000 } })
  @Get(':placeId')
  async details(
    @Param('placeId') placeId: string,
    @Query('sessionToken') sessionToken?: string,
  ) {
    const key = this.getApiKey();
    if (!key) {
      return { provider: 'unconfigured' };
    }
    const safeId = encodeURIComponent(String(placeId || '').trim());
    const cacheKey = safeId;
    const cached = this.getCached(this.detailsCache, cacheKey);
    if (cached) return cached;

    const qs = sessionToken
      ? `?sessionToken=${encodeURIComponent(String(sessionToken).trim())}`
      : '';
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), GOOGLE_TIMEOUT_MS);
    try {
      const res = await fetch(
        `https://places.googleapis.com/v1/places/${safeId}${qs}`,
        {
          signal: controller.signal,
          headers: {
            'X-Goog-Api-Key': key,
            'X-Goog-FieldMask': 'id,displayName,formattedAddress,location',
          },
        },
      );
      if (!res.ok) return { provider: 'google_error', status: res.status };
      const data = (await res.json()) as {
        id?: string;
        displayName?: { text?: string };
        formattedAddress?: string;
        location?: { latitude?: number; longitude?: number };
      };
      const lat = Number(data.location?.latitude);
      const lng = Number(data.location?.longitude);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        return { provider: 'google_empty' };
      }
      const result = {
        provider: 'google',
        placeId: data.id || placeId,
        title: data.displayName?.text || data.formattedAddress?.split(',')[0] || 'Selected place',
        subtitle: data.formattedAddress || 'India',
        lat,
        lng,
      };
      this.setCached(this.detailsCache, cacheKey, result, DETAILS_TTL_MS);
      return result;
    } catch {
      return { provider: 'google_timeout' };
    } finally {
      clearTimeout(timer);
    }
  }
}
