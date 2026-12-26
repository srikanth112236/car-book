import { describe, expect, it } from 'vitest';
import {
  googleMapsDirectionsLink,
  googleMapsEmbedDirectionsUrl,
  googleMapsEmbedPlaceUrl,
  googleMapsSearchLink,
  mapsProvider,
} from './google-maps';

describe('Google Maps link/embed helpers', () => {
  const origin = { lat: 12.971599, lng: 77.594563 };
  const destination = { lat: 12.92527, lng: 77.632477 };

  it('builds a keyless Google Maps directions embed URL with encoded coordinates', () => {
    const url = googleMapsEmbedDirectionsUrl(origin, destination);
    expect(url).toBeTruthy();
    const parsed = new URL(url!);
    expect(parsed.hostname).toBe('maps.google.com');
    expect(parsed.searchParams.get('output')).toBe('embed');
    expect(parsed.searchParams.get('saddr')).toBe('12.971599,77.594563');
    expect(parsed.searchParams.get('daddr')).toBe('12.925270,77.632477');
    expect(googleMapsEmbedDirectionsUrl(origin, null)).toBeNull();
    expect(googleMapsEmbedDirectionsUrl({ lat: 200, lng: 0 }, destination)).toBeNull();
  });

  it('builds place embed, directions deep link and search link', () => {
    expect(googleMapsEmbedPlaceUrl(origin)).toContain('q=12.971599%2C77.594563');
    expect(googleMapsEmbedPlaceUrl(null)).toBeNull();
    const dir = googleMapsDirectionsLink(origin, destination)!;
    expect(dir).toContain('https://www.google.com/maps/dir/?api=1');
    expect(dir).toContain('origin=12.971599%2C77.594563');
    expect(dir).toContain('destination=12.925270%2C77.632477');
    expect(googleMapsSearchLink('Mumbai listings')).toBe(
      'https://www.google.com/maps/search/?api=1&query=Mumbai%20listings',
    );
  });

  it('defaults to Google Maps unless explicitly switched to OSM/Leaflet', () => {
    expect(['google', 'osm']).toContain(mapsProvider());
    expect(mapsProvider()).toBe('google');
  });
});
