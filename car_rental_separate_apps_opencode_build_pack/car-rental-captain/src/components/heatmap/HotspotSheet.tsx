import BottomSheet, { BottomSheetScrollView } from '@gorhom/bottom-sheet';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Navigation2, RefreshCw } from 'lucide-react-native';
import { memo, useMemo, useRef } from 'react';
import { Linking, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { ASSETS_3D } from '../../constants/assets3d';
import { colors, fonts, radii, spacing } from '../../theme/tokens';
import { StatusPill } from '../ui/Primitives';
import type { DemandLevel, HeatmapZoneSummary } from './mockHotspots';

const p = colors.light;

export type DemandFilter = 'all' | DemandLevel;
export type ZoneSort = 'earnings' | 'nearest';

const FILTERS: { id: DemandFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'high', label: 'High' },
  { id: 'medium', label: 'Medium' },
  { id: 'low', label: 'Low' },
];

export type EnrichedZone = HeatmapZoneSummary & {
  distanceKm?: number;
  etaMin?: number;
};

type HotspotSheetProps = {
  zones: EnrichedZone[];
  selectedZoneId: string | null;
  filter: DemandFilter;
  sortBy: ZoneSort;
  ttlSec: number;
  suppressedCellCount: number;
  onChangeFilter: (next: DemandFilter) => void;
  onChangeSort: (next: ZoneSort) => void;
  onSelectZone: (zone: EnrichedZone) => void;
  onRefresh: () => void;
};

function openMapsNavigation(lat: number, lng: number, label?: string) {
  const encoded = encodeURIComponent(label || 'Hotspot Zone');
  const url =
    Platform.OS === 'ios'
      ? `http://maps.apple.com/?daddr=${lat},${lng}&q=${encoded}`
      : `https://www.google.com/maps/dir/?api=1&destination=${lat},${lng}`;
  void Linking.openURL(url).catch(() => {});
}

export const HotspotSheet = memo(function HotspotSheet({
  zones,
  selectedZoneId,
  filter,
  sortBy,
  ttlSec,
  suppressedCellCount,
  onChangeFilter,
  onChangeSort,
  onSelectZone,
  onRefresh,
}: HotspotSheetProps) {
  const insets = useSafeAreaInsets();
  const sheetRef = useRef<BottomSheet>(null);
  const snapPoints = useMemo(() => ['28%', '62%'], []);
  const topZone = zones[0];

  return (
    <BottomSheet
      ref={sheetRef}
      index={0}
      snapPoints={snapPoints}
      enablePanDownToClose={false}
      enableOverDrag={false}
      backgroundStyle={styles.sheetBg}
      handleIndicatorStyle={styles.grabber}
    >
      <BottomSheetScrollView
        showsVerticalScrollIndicator={false}
        contentContainerStyle={[
          styles.content,
          { paddingBottom: Math.max(insets.bottom, 16) + 12 },
        ]}
      >
        {/* Header Summary */}
        <View style={styles.headRow}>
          <View style={styles.fireWrap}>
            <Image
              source={ASSETS_3D.utility.heatmapFire}
              style={styles.fireImg}
              contentFit="cover"
              cachePolicy="memory-disk"
            />
          </View>
          <View style={styles.headCopy}>
            <Text style={styles.title}>Live Demand Hotspots</Text>
            <Text style={styles.sub} numberOfLines={1}>
              Refreshes every {ttlSec}s · No customer GPS shown
            </Text>
          </View>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh demand heatmap"
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              onRefresh();
            }}
            style={({ pressed }) => [styles.refreshBtn, pressed && styles.pressed]}
          >
            <RefreshCw color={p.primary} size={17} strokeWidth={2.4} />
          </Pressable>
        </View>

        {/* Demand Level Filter Pills */}
        <View style={styles.filterRow} accessibilityRole="tablist">
          {FILTERS.map((item) => {
            const active = filter === item.id;
            return (
              <Pressable
                key={item.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => {});
                  onChangeFilter(item.id);
                }}
                style={({ pressed }) => [
                  styles.filterPill,
                  active && styles.filterPillActive,
                  pressed && styles.pressed,
                ]}
              >
                <Text
                  style={[styles.filterText, active && styles.filterTextActive]}
                  maxFontSizeMultiplier={1.2}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Top Zone Callout */}
        {topZone ? (
          <View style={styles.topCallout}>
            <View style={styles.topCalloutCopy}>
              <Text style={styles.topCalloutLabel}>TOP ZONE NOW</Text>
              <Text style={styles.topCalloutTitle} numberOfLines={1}>
                {topZone.label || topZone.zoneId}
              </Text>
              <Text style={styles.topCalloutMeta}>
                {topZone.demandCount} req · est.{' '}
                {formatInrPaise(topZone.projectedEarningsPaise)}
                {typeof topZone.distanceKm === 'number'
                  ? ` · ${topZone.distanceKm.toFixed(1)} km (~${topZone.etaMin ?? 1}m)`
                  : ''}
              </Text>
            </View>
            {topZone.center ? (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Navigate to ${topZone.label || 'top zone'}`}
                onPress={() => {
                  void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(() => {});
                  openMapsNavigation(
                    topZone.center!.latitude,
                    topZone.center!.longitude,
                    topZone.label,
                  );
                }}
                style={({ pressed }) => [styles.navBtn, pressed && styles.pressed]}
              >
                <Navigation2 color="#FFFFFF" size={14} strokeWidth={2.4} />
                <Text style={styles.navBtnText}>Go</Text>
              </Pressable>
            ) : null}
          </View>
        ) : (
          <View style={styles.quietBox}>
            <Text style={styles.quietText}>
              Quiet right now — drag up or try another demand filter.
            </Text>
          </View>
        )}

        {/* Legend + Sort Strip */}
        <View style={styles.legendRow}>
          <StatusPill label="● High" tone="danger" />
          <StatusPill label="● Med" tone="amber" />
          <StatusPill label="● Low" tone="emerald" />
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Sort hotspots by ${sortBy === 'earnings' ? 'nearest' : 'best earnings'}`}
            onPress={() => {
              void Haptics.selectionAsync().catch(() => {});
              onChangeSort(sortBy === 'earnings' ? 'nearest' : 'earnings');
            }}
            style={({ pressed }) => [styles.sortBtn, pressed && styles.pressed]}
          >
            <Text style={styles.sortText}>
              {sortBy === 'earnings' ? 'Sort: Best ₹' : 'Sort: Nearest'}
            </Text>
          </Pressable>
          {suppressedCellCount > 0 ? (
            <Text style={styles.suppressedText}>
              {suppressedCellCount} hidden for privacy
            </Text>
          ) : null}
        </View>

        {/* Ranked Hotspots List */}
        {zones.length > 0 ? (
          <View style={styles.listWrap}>
            {zones.map((zone, idx) => {
              const selected = selectedZoneId === zone.zoneId;
              const tone =
                zone.demandLevel === 'high'
                  ? 'danger'
                  : zone.demandLevel === 'medium'
                    ? 'amber'
                    : 'emerald';
              return (
                <Pressable
                  key={zone.zoneId}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => {});
                    onSelectZone(zone);
                  }}
                  style={({ pressed }) => [
                    styles.zoneCard,
                    selected && styles.zoneCardSelected,
                    pressed && styles.pressed,
                  ]}
                >
                  <View style={styles.rankBadge}>
                    <Text style={styles.rankText}>{idx + 1}</Text>
                  </View>
                  <View style={styles.zoneCopy}>
                    <Text style={styles.zoneTitle} numberOfLines={1}>
                      {zone.label || zone.zoneId}
                    </Text>
                    <Text style={styles.zoneSub}>
                      {zone.demandCount} req · avg {formatInrPaise(zone.avgNetEarningsPaise)}
                      {typeof zone.distanceKm === 'number'
                        ? ` · ${zone.distanceKm.toFixed(1)} km`
                        : ''}
                    </Text>
                  </View>
                  <View style={styles.zoneRight}>
                    <Text style={styles.zoneProj}>
                      {formatInrPaise(zone.projectedEarningsPaise)}
                    </Text>
                    <StatusPill
                      label={(zone.demandLevel || 'low').toUpperCase()}
                      tone={tone}
                    />
                  </View>
                </Pressable>
              );
            })}
          </View>
        ) : null}
      </BottomSheetScrollView>
    </BottomSheet>
  );
});

const styles = StyleSheet.create({
  sheetBg: {
    backgroundColor: p.background,
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    borderTopWidth: 1,
    borderColor: '#DDE6DF',
  },
  grabber: { width: 38, height: 4, borderRadius: 2, backgroundColor: p.outlineVariant },
  content: {
    width: '100%',
    maxWidth: 640,
    alignSelf: 'center',
    paddingHorizontal: spacing.pageMargin,
    gap: 11,
  },
  headRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  fireWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: '#071A14',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.25)',
  },
  fireImg: { width: '100%', height: '100%' },
  headCopy: { flex: 1, gap: 1 },
  title: { fontFamily: fonts.extrabold, fontSize: 16, color: p.onBackground },
  sub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  refreshBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterRow: {
    flexDirection: 'row',
    backgroundColor: '#E8EEEA',
    borderRadius: radii.full,
    padding: 3,
    gap: 3,
  },
  filterPill: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
  },
  filterPillActive: { backgroundColor: '#071A14' },
  filterText: { fontFamily: fonts.bold, fontSize: 12, color: p.onSurfaceVariant },
  filterTextActive: { color: '#FCD34D' },
  topCallout: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#071A14',
    borderRadius: radii.lg,
    padding: 13,
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.16)',
  },
  topCalloutCopy: { flex: 1, gap: 1 },
  topCalloutLabel: {
    color: '#FCD34D',
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    letterSpacing: 0.8,
  },
  topCalloutTitle: { color: '#FFFFFF', fontFamily: fonts.bold, fontSize: 15 },
  topCalloutMeta: {
    color: '#A7F3D0',
    fontFamily: fonts.medium,
    fontSize: 12,
    fontVariant: ['tabular-nums'],
  },
  navBtn: {
    minHeight: 42,
    paddingHorizontal: 14,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  navBtnText: { color: '#FFFFFF', fontFamily: fonts.extrabold, fontSize: 13 },
  quietBox: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDE6DF',
  },
  quietText: { fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  legendRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 7 },
  sortBtn: {
    marginLeft: 'auto',
    minHeight: 28,
    justifyContent: 'center',
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  sortText: { fontFamily: fonts.bold, fontSize: 11, color: p.primary },
  suppressedText: { fontFamily: fonts.medium, fontSize: 11, color: p.outline },
  listWrap: { gap: 8 },
  zoneCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    padding: 12,
    borderWidth: 1,
    borderColor: '#DDE6DF',
  },
  zoneCardSelected: {
    borderColor: p.primary,
    backgroundColor: '#F1FBF6',
  },
  rankBadge: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: '#071A14',
    alignItems: 'center',
    justifyContent: 'center',
  },
  rankText: { color: '#FCD34D', fontFamily: fonts.extrabold, fontSize: 12 },
  zoneCopy: { flex: 1, gap: 2 },
  zoneTitle: { fontFamily: fonts.bold, fontSize: 14, color: p.onBackground },
  zoneSub: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  zoneRight: { alignItems: 'flex-end', gap: 4 },
  zoneProj: {
    fontFamily: fonts.extrabold,
    fontSize: 14,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  pressed: { opacity: 0.82 },
});
