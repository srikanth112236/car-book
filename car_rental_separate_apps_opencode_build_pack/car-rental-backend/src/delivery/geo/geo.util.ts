import { BadRequestException } from '@nestjs/common';
import {
  UNITS,
  cellToLatLng,
  getHexagonEdgeLengthAvg,
  getResolution,
  gridDisk,
  isValidCell,
  latLngToCell,
} from 'h3-js';
import { haversineKm, LatLng } from '../providers/geo.util';

export { haversineKm };
export type { LatLng };

export const H3_CLUSTER_RESOLUTION = 8;
export const H3_CELL_RESOLUTION = 9;

export function assertGeoQuery(lat: number, lng: number, radiusKm: number): void {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90) {
    throw new BadRequestException('lat must be a number between -90 and 90');
  }
  if (!Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new BadRequestException('lng must be a number between -180 and 180');
  }
  if (!Number.isFinite(radiusKm) || radiusKm <= 0 || radiusKm > 100) {
    throw new BadRequestException('radiusKm must be between 1 and 100');
  }
}

export function h3Cell(lat: number, lng: number, resolution: number = H3_CELL_RESOLUTION): string {
  assertGeoQuery(lat, lng, 1);
  return latLngToCell(lat, lng, resolution);
}

export function h3CellPair(lat: number, lng: number): { h3r8: string; h3r9: string } {
  return {
    h3r8: latLngToCell(lat, lng, H3_CLUSTER_RESOLUTION),
    h3r9: latLngToCell(lat, lng, H3_CELL_RESOLUTION),
  };
}

export function isValidH3Cell(cell: string, resolution?: number): boolean {
  if (!cell || !isValidCell(cell)) return false;
  return resolution === undefined || getResolution(cell) === resolution;
}

/**
 * H3 grid disk covering a radius: center cell + k rings where k is derived
 * from the average hex edge length at the resolution (over-covers slightly so
 * callers still apply an exact Haversine/road-distance filter).
 */
export function h3CellsForRadius(
  lat: number,
  lng: number,
  radiusKm: number,
  resolution: number = H3_CELL_RESOLUTION,
): string[] {
  assertGeoQuery(lat, lng, radiusKm);
  const center = latLngToCell(lat, lng, resolution);
  const edgeKm = getHexagonEdgeLengthAvg(resolution, UNITS.km);
  const k = Math.max(1, Math.ceil(radiusKm / Math.max(edgeKm, 0.1)) + 1);
  return gridDisk(center, k);
}

export function h3CellCenter(cell: string): LatLng {
  const [lat, lng] = cellToLatLng(cell);
  return { lat, lng };
}

export function distanceToCellCenterKm(lat: number, lng: number, cell: string): number {
  return haversineKm({ lat, lng }, h3CellCenter(cell));
}
