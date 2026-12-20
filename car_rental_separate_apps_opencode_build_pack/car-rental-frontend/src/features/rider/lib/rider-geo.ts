export interface RiderGeoReading {
  geo: { lat: number; lng: number };
  accuracyM: number;
}

/** Read the real device location; never fabricate coordinates. */
export function getRiderGeo(): Promise<RiderGeoReading> {
  return new Promise((resolve, reject) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      reject(new Error('Device location is unavailable. Enable location permission and retry.'));
      return;
    }
    navigator.geolocation.getCurrentPosition(
      (position) => {
        const lat = Number(position.coords.latitude);
        const lng = Number(position.coords.longitude);
        const accuracyM = Math.max(0, Math.round(Number(position.coords.accuracy) || 0));
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          reject(new Error('Device location was invalid. Refresh GPS and retry.'));
          return;
        }
        resolve({ geo: { lat, lng }, accuracyM });
      },
      (geoError) => {
        reject(
          new Error(
            geoError?.message ||
              'Unable to read device location. Enable location permission and retry.',
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 5000 },
    );
  });
}
