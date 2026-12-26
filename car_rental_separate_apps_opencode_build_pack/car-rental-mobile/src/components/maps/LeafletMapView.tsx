import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, type ComponentType } from 'react';
import { StyleSheet, Text, TurboModuleRegistry, View, type StyleProp, type ViewStyle } from 'react-native';
import type { WebViewMessageEvent } from 'react-native-webview';
import type { Region } from 'react-native-maps';

let cachedWebView: ComponentType<any> | null | undefined;
function getSafeWebView(): ComponentType<any> | null {
  if (cachedWebView !== undefined) return cachedWebView;
  try {
    if (!TurboModuleRegistry.get('RNCWebViewModule')) {
      cachedWebView = null;
      return null;
    }
    // Lazy require so older APKs without RNCWebViewModule do not crash at boot.
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const mod = require('react-native-webview');
    cachedWebView = (mod?.WebView ?? mod?.default ?? null) as ComponentType<any> | null;
  } catch {
    cachedWebView = null;
  }
  return cachedWebView;
}

export type LeafletMarker = {
  id: string;
  lat: number;
  lng: number;
  color?: string;
  label?: string;
};

export type LeafletPolyline = {
  id?: string;
  coordinates: { latitude: number; longitude: number }[];
  color?: string;
  width?: number;
};

export type LeafletCircle = {
  id?: string;
  lat: number;
  lng: number;
  radius: number;
  fillColor?: string;
  strokeColor?: string;
  strokeWidth?: number;
};

export type LeafletMapRef = {
  animateToRegion: (region: Partial<Region>, duration?: number) => void;
  animateCamera: (
    camera: { center?: { latitude: number; longitude: number }; zoom?: number },
    options?: { duration?: number },
  ) => void;
  fitToCoordinates: (
    coords: { latitude: number; longitude: number }[],
    options?: { edgePadding?: { top: number; right: number; bottom: number; left: number }; animated?: boolean },
  ) => void;
};

type LeafletMapViewProps = {
  style?: StyleProp<ViewStyle>;
  tileUrl: string;
  initialLat: number;
  initialLng: number;
  initialZoom?: number;
  markers?: LeafletMarker[];
  polylines?: LeafletPolyline[];
  circles?: LeafletCircle[];
  onPanDrag?: () => void;
  onRegionChangeComplete?: (region: Region) => void;
  onPress?: (lat: number, lng: number) => void;
};

function deltaFromZoom(zoom: number): number {
  const safeZoom = Math.max(2, Math.min(20, zoom));
  return 360 / Math.pow(2, safeZoom);
}

export const LeafletMapView = forwardRef<LeafletMapRef, LeafletMapViewProps>(
  function LeafletMapView(
    {
      style,
      tileUrl,
      initialLat,
      initialLng,
      initialZoom = 15,
      markers = [],
      polylines = [],
      circles = [],
      onPanDrag,
      onRegionChangeComplete,
      onPress,
    },
    ref,
  ) {
    const webRef = useRef<{ injectJavaScript: (js: string) => void } | null>(null);
    const readyRef = useRef(false);
    const pendingJsRef = useRef<string[]>([]);

    const runJs = (script: string) => {
      if (!readyRef.current) {
        pendingJsRef.current.push(script);
        return;
      }
      webRef.current?.injectJavaScript(`${script}; true;`);
    };

    useImperativeHandle(ref, () => ({
      animateToRegion(region) {
        const lat = region.latitude;
        const lng = region.longitude;
        if (typeof lat !== 'number' || typeof lng !== 'number') return;
        const zoom =
          typeof region.latitudeDelta === 'number' && region.latitudeDelta > 0
            ? Math.max(3, Math.min(18, Math.round(Math.log2(360 / region.latitudeDelta))))
            : undefined;
        runJs(
          `window.__moveTo && window.__moveTo(${lat}, ${lng}, ${zoom ?? 'null'})`,
        );
      },
      animateCamera(camera) {
        const lat = camera.center?.latitude;
        const lng = camera.center?.longitude;
        if (typeof lat !== 'number' || typeof lng !== 'number') return;
        const zoom = typeof camera.zoom === 'number' ? Math.max(3, Math.min(18, Math.round(camera.zoom))) : undefined;
        runJs(
          `window.__moveTo && window.__moveTo(${lat}, ${lng}, ${zoom ?? 'null'})`,
        );
      },
      fitToCoordinates(coords) {
        if (!Array.isArray(coords) || coords.length === 0) return;
        const pts = coords.map((c) => [c.latitude, c.longitude]);
        runJs(`window.__fitBounds && window.__fitBounds(${JSON.stringify(pts)})`);
      },
    }));

    useEffect(() => {
      runJs(
        `window.__updateOverlays && window.__updateOverlays(${JSON.stringify({
          markers,
          polylines,
          circles,
        })})`,
      );
    }, [markers, polylines, circles]);

    const html = useMemo(() => {
      const safeTileUrl = JSON.stringify(tileUrl);
      const safeInit = JSON.stringify({
        lat: initialLat,
        lng: initialLng,
        zoom: initialZoom,
      });
      return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no" />
<link rel="stylesheet" href="https://unpkg.com/leaflet@1.9.4/dist/leaflet.css" />
<style>
  html, body, #map { margin: 0; padding: 0; width: 100%; height: 100%; background: #e8f0ec; overflow: hidden; }
  .leaflet-control-attribution { font-size: 9px !important; opacity: 0.7; }
</style>
</head>
<body>
<div id="map"></div>
<script src="https://unpkg.com/leaflet@1.9.4/dist/leaflet.js"></script>
<script>
  (function () {
    var init = ${safeInit};
    var map = L.map('map', { zoomControl: false, attributionControl: true }).setView([init.lat, init.lng], init.zoom);
    L.tileLayer(${safeTileUrl}, { maxZoom: 19, crossOrigin: true }).addTo(map);
    var layerGroup = L.layerGroup().addTo(map);
    var suppressMoveEnd = false;

    function post(payload) {
      if (window.ReactNativeWebView && window.ReactNativeWebView.postMessage) {
        window.ReactNativeWebView.postMessage(JSON.stringify(payload));
      }
    }

    map.on('dragstart', function () {
      post({ type: 'dragstart' });
    });

    map.on('click', function (e) {
      post({ type: 'press', lat: e.latlng.lat, lng: e.latlng.lng });
    });

    map.on('moveend', function () {
      if (suppressMoveEnd) {
        suppressMoveEnd = false;
        return;
      }
      var c = map.getCenter();
      post({ type: 'moveend', lat: c.lat, lng: c.lng, zoom: map.getZoom() });
    });

    window.__moveTo = function (lat, lng, zoom) {
      suppressMoveEnd = true;
      if (zoom !== null && zoom !== undefined) {
        map.setView([lat, lng], zoom, { animate: true });
      } else {
        map.panTo([lat, lng], { animate: true });
      }
    };

    window.__fitBounds = function (pts) {
      if (!pts || !pts.length) return;
      suppressMoveEnd = true;
      if (pts.length === 1) {
        map.setView(pts[0], 15, { animate: true });
      } else {
        map.fitBounds(pts, { padding: [48, 48], animate: true });
      }
    };

    window.__updateOverlays = function (data) {
      layerGroup.clearLayers();
      if (!data) return;
      (data.circles || []).forEach(function (c) {
        L.circle([c.lat, c.lng], {
          radius: c.radius,
          color: c.strokeColor || '#047857',
          weight: c.strokeWidth || 1.5,
          fillColor: c.fillColor || 'rgba(4,120,87,0.12)',
          fillOpacity: 1,
        }).addTo(layerGroup);
      });
      (data.polylines || []).forEach(function (p) {
        var pts = (p.coordinates || []).map(function (pt) { return [pt.latitude, pt.longitude]; });
        if (pts.length >= 2) {
          L.polyline(pts, { color: p.color || '#005D42', weight: p.width || 4 }).addTo(layerGroup);
        }
      });
      (data.markers || []).forEach(function (m) {
        L.circleMarker([m.lat, m.lng], {
          radius: 7,
          color: '#FFFFFF',
          weight: 2,
          fillColor: m.color || '#005D42',
          fillOpacity: 1,
        }).addTo(layerGroup);
      });
    };

    post({ type: 'ready' });
  })();
</script>
</body>
</html>`;
      // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tileUrl]);

    const handleMessage = (event: WebViewMessageEvent) => {
      try {
        const msg = JSON.parse(event.nativeEvent.data || '{}');
        if (msg.type === 'ready') {
          console.log('[LEAFLET] READY tileUrl=', tileUrl.replace(/apiKey=.+/, 'apiKey=***'));
          readyRef.current = true;
          const queued = pendingJsRef.current.splice(0);
          for (const script of queued) {
            webRef.current?.injectJavaScript(`${script}; true;`);
          }
          runJs(
            `window.__updateOverlays && window.__updateOverlays(${JSON.stringify({
              markers,
              polylines,
              circles,
            })})`,
          );
          return;
        }
        if (msg.type === 'dragstart') {
          onPanDrag?.();
          return;
        }
        if (msg.type === 'press' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
          onPress?.(msg.lat, msg.lng);
          return;
        }
        if (msg.type === 'moveend' && typeof msg.lat === 'number' && typeof msg.lng === 'number') {
          const delta = deltaFromZoom(Number(msg.zoom) || 15);
          onRegionChangeComplete?.({
            latitude: msg.lat,
            longitude: msg.lng,
            latitudeDelta: delta,
            longitudeDelta: delta,
          });
        }
      } catch {
        // Ignore malformed WebView message.
      }
    };

    const WebView = getSafeWebView();
    if (!WebView) {
      return (
        <View style={[styles.wrap, styles.fallback, style]}>
          <Text style={styles.fallbackText}>Map requires rebuilt dev APK (missing WebView module)</Text>
        </View>
      );
    }

    return (
      <View style={[styles.wrap, style]}>
        <WebView
          ref={webRef}
          source={{ html, baseUrl: 'https://maps.geoapify.com' }}
          style={styles.webview}
          originWhitelist={['*']}
          javaScriptEnabled
          domStorageEnabled
          mixedContentMode="compatibility"
          onMessage={handleMessage}
          onError={(e: any) => console.log('[LEAFLET] WEBVIEW_ERR', e?.nativeEvent?.description)}
          onHttpError={(e: any) => console.log('[LEAFLET] HTTP_ERR', e?.nativeEvent?.statusCode, e?.nativeEvent?.url)}
          overScrollMode="never"
          bounces={false}
          showsHorizontalScrollIndicator={false}
          showsVerticalScrollIndicator={false}
        />
      </View>
    );
  },
);

const styles = StyleSheet.create({
  wrap: {
    flex: 1,
    backgroundColor: '#e8f0ec',
  },
  webview: {
    flex: 1,
    backgroundColor: 'transparent',
  },
  fallback: {
    alignItems: 'center',
    justifyContent: 'center',
    padding: 16,
  },
  fallbackText: {
    fontSize: 12,
    color: '#065F46',
    textAlign: 'center',
  },
});
