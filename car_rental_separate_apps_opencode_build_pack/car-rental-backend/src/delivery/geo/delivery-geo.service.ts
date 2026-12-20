import { BadRequestException, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { PincodeCentroid, PincodeCentroidDocument } from './pincode-centroid.schema';
import {
  centroidGeoJson,
  getPincodeCentroid,
  getPincodeCentroidMeta,
  listCityCentroids,
  PincodeCentroidRecord,
} from './pincode-centroids';
import { assertGeoQuery, h3CellsForRadius } from './geo.util';
import { haversineKm } from '../providers/geo.util';

export interface NearbyPincodesQuery {
  lat: number;
  lng: number;
  radiusKm?: number;
  limit?: number;
  strategy?: 'geo' | 'h3';
}

export interface NearbyPincodeItem {
  pincode: string;
  lat: number;
  lng: number;
  distanceKm: number;
  accuracyKm: number;
  precision: string;
  source: string;
  h3r9: string;
}

const PIN_PATTERN = /^[1-9][0-9]{5}$/;

@Injectable()
export class DeliveryGeoService {
  constructor(@InjectModel(PincodeCentroid.name) private readonly centroids: Model<PincodeCentroidDocument>) {}

  /** Fast local catalog lookup (no DB round-trip, matches seed data source). */
  lookupPincode(pincode: string): PincodeCentroidRecord & { geo: { type: string; coordinates: [number, number] } } {
    const pin = String(pincode || '').trim();
    if (!PIN_PATTERN.test(pin)) throw new BadRequestException('pincode must be a valid 6-digit Indian PIN');
    const record = getPincodeCentroid(pin);
    if (!record) throw new BadRequestException(`Unknown pincode ${pin}`);
    return { ...record, geo: centroidGeoJson(record) };
  }

  meta() {
    return { ...getPincodeCentroidMeta(), cities: listCityCentroids().length };
  }

  async findNearbyPincodes(input: NearbyPincodesQuery) {
    const lat = Number(input.lat);
    const lng = Number(input.lng);
    const radiusKm = Number(input.radiusKm ?? 10);
    const limit = Math.min(50, Math.max(1, Number(input.limit ?? 10)));
    const strategy = input.strategy === 'h3' ? 'h3' : 'geo';
    assertGeoQuery(lat, lng, radiusKm);

    let items: NearbyPincodeItem[];
    if (strategy === 'h3') {
      items = await this.findNearbyByH3(lat, lng, radiusKm, limit);
    } else {
      items = await this.findNearbyByGeoNear(lat, lng, radiusKm, limit);
    }

    return {
      query: { lat, lng, radiusKm, limit, strategy },
      distanceBasis: 'straight-line-centroid' as const,
      approximate: true,
      note: 'Distances are straight-line Haversine from PIN centroid, not road distance (road distance comes from the routing provider).',
      count: items.length,
      items,
    };
  }

  private async findNearbyByGeoNear(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number,
  ): Promise<NearbyPincodeItem[]> {
    const rows: any[] = await this.centroids.aggregate([
      {
        $geoNear: {
          near: { type: 'Point', coordinates: [lng, lat] },
          distanceField: 'distanceM',
          maxDistance: radiusKm * 1000,
          spherical: true,
          key: 'geo',
        },
      },
      { $limit: limit },
      {
        $project: {
          _id: 0,
          pincode: 1,
          lat: 1,
          lng: 1,
          distanceM: 1,
          accuracyKm: 1,
          precision: 1,
          source: 1,
          h3r9: 1,
        },
      },
    ]);
    return rows.map((row) => ({
      pincode: row.pincode,
      lat: row.lat,
      lng: row.lng,
      distanceKm: Math.round((Number(row.distanceM) / 1000) * 100) / 100,
      accuracyKm: row.accuracyKm,
      precision: row.precision,
      source: row.source,
      h3r9: row.h3r9,
    }));
  }

  private async findNearbyByH3(
    lat: number,
    lng: number,
    radiusKm: number,
    limit: number,
  ): Promise<NearbyPincodeItem[]> {
    const cells = h3CellsForRadius(lat, lng, radiusKm, 9);
    const rows: any[] = await this.centroids
      .find({ h3r9: { $in: cells } })
      .select('pincode lat lng accuracyKm precision source h3r9 -_id')
      .lean();
    return rows
      .map((row) => ({
        pincode: row.pincode,
        lat: row.lat,
        lng: row.lng,
        distanceKm: Math.round(haversineKm({ lat, lng }, { lat: row.lat, lng: row.lng }) * 100) / 100,
        accuracyKm: row.accuracyKm,
        precision: row.precision,
        source: row.source,
        h3r9: row.h3r9,
      }))
      .filter((row) => row.distanceKm <= radiusKm)
      .sort((a, b) => a.distanceKm - b.distanceKm || a.pincode.localeCompare(b.pincode))
      .slice(0, limit);
  }
}
