import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import * as Location from 'expo-location';
import { router } from 'expo-router';
import { ChevronLeft, Crosshair } from 'lucide-react-native';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import MapView, { Polygon, type MapStyleElement } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../services/mapTiles';
import { LeafletMapView } from '../components/maps/LeafletMapView';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api } from '../api/client';
import {
  HotspotSheet,
  type DemandFilter,
  type EnrichedZone,
  type ZoneSort,
} from '../components/heatmap/HotspotSheet';
import type {
  DemandLevel,
  HeatmapCell,
  HeatmapResponse,
  HeatmapZoneSummary,
} from '../components/heatmap/mockHotspots';
import { colors, elevation, fonts, radii, spacing } from '../theme/tokens';

const p = colors.light;

const CALM_EMERALD_MAP_STYLE: MapStyleElement[] = [
  { elementType: 'geometry', stylers: [{ color: '#EEF4F0' }] },
  { elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#5F6F66' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#F6FBF5' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ color: '#D7EBDF' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#E1EAE4' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#CFE4DF' }] },
];

const LEVEL_FILL: Record<DemandLevel, string> = {
  low: 'rgba(5, 150, 105, 0.22)',
  medium: 'rgba(217, 119, 6, 0.34)',
  high: 'rgba(220, 38, 38, 0.42)',
};

const LEVEL_STROKE: Record<DemandLevel, string> = {
  low: 'rgba(4, 120, 87, 0.75)',
  medium: 'rgba(180, 83, 9, 0.9)',
  high: 'rgba(185, 28, 28, 0.95)',
};

const DEFAULT_REGION = {
  latitude: 17.445,
  longitude: 78.365,
  latitudeDelta: 0.085,
  longitudeDelta: 0.085,
};

function polygonCenter(poly: { latitude: number; longitude: number }[]) {
  if (poly.length === 0) return { latitude: DEFAULT_REGION.latitude, longitude: DEFAULT_REGION.longitude };
  const sum = poly.reduce(
    (acc, pt) => ({ latitude: acc.latitude + pt.latitude, longitude: acc.longitude + pt.longitude }),
    { latitude: 0, longitude: 0 },
  );
  return { latitude: sum.latitude / poly.length, longitude: sum.longitude / poly.length };
}

function haversineKm(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }) {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.latitude - a.latitude);
  const dLon = toRad(b.longitude - a.longitude);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLon / 2);
  const h = s1 * s1 + Math.cos(toRad(a.latitude)) * Math.cos(toRad(b.latitude)) * s2 * s2;
  return 6371 * 2 * Math.atan2(Math.sqrt(h), Math.sqrt(1 - h));
}

export default function CaptainDemandHeatmapScreen() {
  const insets = useSafeAreaInsets();
  const mapRef = useRef<MapView | null>(null);
  const [filter, setFilter] = useState<DemandFilter>('all');
  const [sortBy, setSortBy] = useState<ZoneSort>('earnings');
  const [selectedZoneId, setSelectedZoneId] = useState<string | null>(null);
  const [userCoords, setUserCoords] = useState({
    latitude: DEFAULT_REGION.latitude,
    longitude: DEFAULT_REGION.longitude,
  });

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      try {
        const perm = await Location.getForegroundPermissionsAsync();
        if (perm.status !== 'granted' || cancelled) return;
        const pos = await Location.getCurrentPositionAsync({
          accuracy: Location.Accuracy.Balanced,
        });
        if (!cancelled && pos) {
          setUserCoords({ latitude: pos.coords.latitude, longitude: pos.coords.longitude });
        }
      } catch {
        /* fallback to DEFAULT_REGION */
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  const { data: liveData, refetch } = useQuery({
    queryKey: ['captain-demand-heatmap'],
    refetchInterval: 60_000,
    staleTime: 60_000,
    queryFn: () =>
      api<HeatmapResponse>('/rider/rides/heatmap').catch(
        (): HeatmapResponse => ({
          ttlSec: 180,
          cells: [],
          zoneSummaries: [],
        }),
      ),
  });

  const activeData = liveData;

  const visibleCells = useMemo(() => {
    const all = activeData?.cells ?? [];
    if (filter === 'all') return all;
    return all.filter((c) => c.demandLevel === filter);
  }, [activeData?.cells, filter]);

  const rankedZones: EnrichedZone[] = useMemo(() => {
    const raw = activeData?.zoneSummaries ?? [];
    const cellMap = new Map<string, HeatmapCell>();
    for (const c of activeData?.cells ?? []) cellMap.set(c.cellId, c);
    return raw
      .map((z) => {
        const cell = cellMap.get(z.zoneId);
        const center = z.center ?? (cell ? polygonCenter(cell.polygon) : undefined);
        const distanceKm = center ? haversineKm(userCoords, center) : undefined;
        const etaMin =
          typeof distanceKm === 'number' ? Math.max(1, Math.round((distanceKm / 24) * 60)) : undefined;
        return {
          ...z,
          label: z.label ?? cell?.label,
          demandLevel: z.demandLevel ?? cell?.demandLevel ?? 'low',
          center,
          distanceKm,
          etaMin,
        };
      })
      .filter((z) => filter === 'all' || z.demandLevel === filter)
      .sort((a, b) =>
        sortBy === 'nearest'
          ? (a.distanceKm ?? 999) - (b.distanceKm ?? 999)
          : b.projectedEarningsPaise - a.projectedEarningsPaise,
      );
  }, [activeData?.cells, activeData?.zoneSummaries, filter, sortBy, userCoords]);

  const focusZone = useCallback(
    (zone: HeatmapZoneSummary) => {
      setSelectedZoneId(zone.zoneId);
      const target = zone.center;
      if (target) {
        mapRef.current?.animateToRegion(
          { ...target, latitudeDelta: 0.036, longitudeDelta: 0.036 },
          380,
        );
      }
    },
    [],
  );

  const handleRecenterAll = useCallback(() => {
    void Haptics.selectionAsync().catch(() => {});
    const pts = visibleCells.flatMap((c) => c.polygon);
    if (pts.length >= 3) {
      mapRef.current?.fitToCoordinates(pts, {
        edgePadding: { top: 110, right: 44, bottom: 260, left: 44 },
        animated: true,
      });
      return;
    }
    mapRef.current?.animateToRegion(DEFAULT_REGION, 350);
  }, [visibleCells]);

  return (
    <View style={styles.container}>
      {getMapTileUrlTemplate('osm-carto') ? (
        <LeafletMapView
          style={styles.map}
          tileUrl={getMapTileUrlTemplate('osm-carto')!}
          initialLat={DEFAULT_REGION.latitude}
          initialLng={DEFAULT_REGION.longitude}
          initialZoom={13}
        />
      ) : (
      <MapView
        ref={mapRef}
        style={styles.map}
        mapType="standard"
        customMapStyle={CALM_EMERALD_MAP_STYLE}
        initialRegion={DEFAULT_REGION}
      >
        {visibleCells.map((cell) => {
          const isSelected = selectedZoneId === cell.cellId;
          return (
            <Polygon
              key={cell.cellId}
              coordinates={cell.polygon}
              tappable
              onPress={() => {
                void Haptics.selectionAsync().catch(() => {});
                setSelectedZoneId(cell.cellId);
                mapRef.current?.animateToRegion(
                  { ...polygonCenter(cell.polygon), latitudeDelta: 0.036, longitudeDelta: 0.036 },
                  340,
                );
              }}
              fillColor={LEVEL_FILL[cell.demandLevel]}
              strokeColor={isSelected ? '#071A14' : LEVEL_STROKE[cell.demandLevel]}
              strokeWidth={isSelected ? 3 : 1.5}
            />
          );
        })}
      </MapView>
      )}

      {/* Top Obsidian-Emerald Cockpit Bar */}
      <View style={[styles.topOverlay, { top: insets.top + 8 }]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ChevronLeft color="#FFFFFF" size={22} strokeWidth={2.4} />
        </Pressable>

        <View style={styles.statusPill}>
          <View style={styles.liveDot} />
          <Text style={styles.statusText} numberOfLines={1}>
            {visibleCells.length} ACTIVE ZONE{visibleCells.length === 1 ? '' : 'S'}
          </Text>
        </View>

        <View style={styles.spacer} />
      </View>

      {/* Floating Recenter / Fit-All Button */}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Fit all active demand zones"
        onPress={handleRecenterAll}
        style={({ pressed }) => [
          styles.recenterBtn,
          { top: insets.top + 64 },
          pressed && styles.pressed,
        ]}
      >
        <Crosshair color={p.onBackground} size={18} strokeWidth={2.2} />
      </Pressable>

      <HotspotSheet
        zones={rankedZones}
        selectedZoneId={selectedZoneId}
        filter={filter}
        sortBy={sortBy}
        ttlSec={activeData?.ttlSec ?? 180}
        suppressedCellCount={activeData?.suppressedCellCount ?? 0}
        onChangeFilter={setFilter}
        onChangeSort={setSortBy}
        onSelectZone={focusZone}
        onRefresh={() => void refetch()}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  map: { flex: 1 },
  topOverlay: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#071A14',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.22)',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  statusPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    minHeight: 40,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: '#071A14',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.24)',
    ...elevation.floating,
  },
  liveDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: '#34D399' },
  statusText: {
    color: '#A7F3D0',
    fontFamily: fonts.extrabold,
    fontSize: 11,
    letterSpacing: 0.7,
  },
  spacer: { width: 44 },
  recenterBtn: {
    position: 'absolute',
    right: spacing.pageMargin,
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE6DF',
    alignItems: 'center',
    justifyContent: 'center',
    ...elevation.floating,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.96 }] },
});
