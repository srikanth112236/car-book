import { useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  CheckCircle2,
  Clock,
  MapPin,
  Plus,
  Route,
  Sparkles,
  Trash2,
} from 'lucide-react-native';
import { useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, DEFAULT_COMPANY_ID } from '../../api/client';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../auth/SessionContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Interactive3DIcon } from '../../components/ui/Interactive3DIcon';
import { ASSETS_3D } from '../../constants/assets3d';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

type RoutePoint = {
  id: string;
  label: string;
  lat: number;
  lng: number;
};

type QuoteLeg = {
  fromLabel?: string;
  toLabel?: string;
  distanceKm: number;
  durationMin: number;
};

type MultiStopQuoteResponse = {
  distanceKm: number;
  durationMin: number;
  fare: {
    extraStopFarePaise: number;
    fareSubtotalPaise: number;
    platformFeeChargePaise: number;
    taxPaise: number;
    totalChargePaise: number;
  };
  legs?: QuoteLeg[];
};

const PRESET_SLOTS = [
  { id: 'now', label: 'Now', offsetMin: 0 },
  { id: '30m', label: '+30 min', offsetMin: 30 },
  { id: '1h', label: '+1 hr', offsetMin: 60 },
  { id: '3h', label: '+3 hr', offsetMin: 180 },
  { id: 'tomorrow', label: 'Tmrw 9 AM', offsetMin: 24 * 60 },
];

const EXTRA_STOP_FEE_PAISE = 2000;
const ROAD_FACTOR = 1.25;

function parseStops(raw?: string): RoutePoint[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    if (!Array.isArray(arr)) return [];
    return arr
      .slice(0, 3)
      .filter((s) => Number.isFinite(Number(s?.lat)) && Number.isFinite(Number(s?.lng)))
      .map((s, idx) => ({
        id: String(s.id || `st_${idx}_${s.lat}_${s.lng}`),
        label: String(s.label || s.addressLabel || `Stop ${idx + 1}`),
        lat: Number(s.lat),
        lng: Number(s.lng),
      }));
  } catch {
    return [];
  }
}

function haversineRoadKm(a: RoutePoint, b: RoutePoint): number {
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const R = 6371;
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const s1 = Math.sin(dLat / 2);
  const s2 = Math.sin(dLng / 2);
  const h = s1 * s1 + Math.cos(toRad(a.lat)) * Math.cos(toRad(b.lat)) * s2 * s2;
  return 2 * R * Math.asin(Math.min(1, Math.sqrt(h))) * ROAD_FACTOR;
}

function totalRouteKm(points: RoutePoint[]): number {
  let sum = 0;
  for (let i = 0; i < points.length - 1; i += 1) {
    sum += haversineRoadKm(points[i], points[i + 1]);
  }
  return sum;
}

/**
 * Exact shortest-order optimizer keeping the Start point fixed
 * (and permuting remaining stops + drop, max 4 nodes = 24 permutations).
 */
function findShortestOrderFromStart(points: RoutePoint[]): RoutePoint[] {
  if (points.length <= 2) return points;
  const start = points[0];
  const rest = points.slice(1);
  let best = rest;
  let bestKm = totalRouteKm([start, ...rest]);

  const permute = (arr: RoutePoint[], depth: number) => {
    if (depth === arr.length - 1) {
      const km = totalRouteKm([start, ...arr]);
      if (km < bestKm - 0.001) {
        bestKm = km;
        best = [...arr];
      }
      return;
    }
    for (let i = depth; i < arr.length; i += 1) {
      const copy = [...arr];
      [copy[depth], copy[i]] = [copy[i], copy[depth]];
      permute(copy, depth + 1);
    }
  };
  permute(rest, 0);
  return [start, ...best];
}

function roleLabel(idx: number, total: number): string {
  if (idx === 0) return 'START';
  if (idx === total - 1 && total >= 2) return 'FINAL DROP';
  return `STOP ${idx}`;
}

const FREE_WAIT_MIN = 5; // Matches backend ride-quotes.service.ts default waitingFreeMinutes: 5
const WAIT_OPTIONS = [0, 10, 15, 20] as const;
const WAIT_RATE_PAISE_PER_MIN: Record<'BIKE' | 'AUTO' | 'CAB_MINI' | 'CAB_PRIME' | 'CAB_SUV', number> = {
  BIKE: 150,
  AUTO: 200,
  CAB_MINI: 300,
  CAB_PRIME: 350,
  CAB_SUV: 400,
};

function calcWaitEstimatePaise(waitMin: number, ratePerMinPaise: number): number {
  const billable = Math.max(0, waitMin - FREE_WAIT_MIN);
  return billable * ratePerMinPaise;
}

export default function CustomerScheduledMultiStopScreen() {
  const { t } = useI18n();
  const { user } = useSession();
  const activeCompanyId = user?.companyId || DEFAULT_COMPANY_ID;
  const params = useLocalSearchParams<{
    pickupLabel?: string;
    dropLabel?: string;
    pickupLat?: string;
    pickupLng?: string;
    dropLat?: string;
    dropLng?: string;
    stopsJson?: string;
    scheduledAt?: string;
  }>();

  const [selectedSlot, setSelectedSlot] = useState('now');
  const [activeTab, setActiveTab] = useState<'route' | 'schedule'>('route');
  const [baseNow] = useState(() => Date.now());

  const paramsSignature = `${params.pickupLat || ''}|${params.pickupLng || ''}|${params.dropLat || ''}|${params.dropLng || ''}|${params.stopsJson || ''}`;
  const paramPoints = useMemo(() => {
    const list: RoutePoint[] = [];
    const pLat = Number(params.pickupLat);
    const pLng = Number(params.pickupLng);
    if (Number.isFinite(pLat) && Number.isFinite(pLng) && Boolean(params.pickupLat)) {
      list.push({
        id: 'pickup',
        label: params.pickupLabel || `${pLat.toFixed(4)}, ${pLng.toFixed(4)}`,
        lat: pLat,
        lng: pLng,
      });
    }
    const parsedStops = parseStops(params.stopsJson);
    list.push(...parsedStops);
    const dLat = Number(params.dropLat);
    const dLng = Number(params.dropLng);
    if (Number.isFinite(dLat) && Number.isFinite(dLng) && Boolean(params.dropLat)) {
      list.push({
        id: 'drop',
        label: params.dropLabel || `${dLat.toFixed(4)}, ${dLng.toFixed(4)}`,
        lat: dLat,
        lng: dLng,
      });
    }
    return list;
  }, [params.pickupLat, params.pickupLng, params.pickupLabel, params.dropLat, params.dropLng, params.dropLabel, params.stopsJson]);

  const [routeOverride, setRouteOverride] = useState<{
    signature: string;
    points: RoutePoint[];
    orderMode: 'custom' | 'shortest';
  } | null>(null);

  const [selectedVehicle, setSelectedVehicle] = useState<
    'BIKE' | 'AUTO' | 'CAB_MINI' | 'CAB_PRIME' | 'CAB_SUV'
  >('AUTO');
  const [repeatMode, setRepeatMode] = useState<'once' | 'weekdays' | 'daily'>('once');
  const [waitByStopKey, setWaitByStopKey] = useState<Record<string, number>>({});
  const activeOverride = routeOverride?.signature === paramsSignature ? routeOverride : null;
  const routePoints = activeOverride ? activeOverride.points : paramPoints;
  const orderMode = activeOverride?.orderMode ?? 'custom';

  const setPoints = (next: RoutePoint[], mode: 'custom' | 'shortest' = 'custom') => {
    setRouteOverride({ signature: paramsSignature, points: next, orderMode: mode });
  };

  const hasPickup = routePoints.length >= 1;
  const hasDrop = routePoints.length >= 2;
  const pickup = hasPickup ? routePoints[0] : null;
  const drop = hasDrop ? routePoints[routePoints.length - 1] : null;
  const middleStops = useMemo(
    () => (routePoints.length > 2 ? routePoints.slice(1, -1) : []),
    [routePoints],
  );

  const slot = PRESET_SLOTS.find((s) => s.id === selectedSlot) ?? PRESET_SLOTS[0];
  const scheduledTime = useMemo(() => new Date(baseNow + slot.offsetMin * 60_000), [baseNow, slot.offsetMin]);

  const serializedMiddleStops = useMemo(() => JSON.stringify(middleStops), [middleStops]);
  const routeKey = useMemo(
    () => routePoints.map((pt) => `${pt.lat.toFixed(5)},${pt.lng.toFixed(5)}`).join(';'),
    [routePoints],
  );

  const shortestPoints = useMemo(
    () => (routePoints.length >= 3 ? findShortestOrderFromStart(routePoints) : routePoints),
    [routePoints],
  );
  const currentEstKm = useMemo(() => totalRouteKm(routePoints), [routePoints]);
  const shortestEstKm = useMemo(() => totalRouteKm(shortestPoints), [shortestPoints]);
  const savingsKm = Math.max(0, currentEstKm - shortestEstKm);
  const isOptimal = routePoints.length >= 3 && savingsKm < 0.15;

  const openPicker = (focus: 'pickup' | 'drop', stopSlot?: string) => {
    router.push({
      pathname: '/ride/location-picker',
      params: {
        focus,
        returnTo: '/ride/scheduled',
        stopsJson: serializedMiddleStops,
        ...(stopSlot ? { stopSlot } : {}),
        ...(pickup ? { pickupLat: String(pickup.lat), pickupLng: String(pickup.lng), pickupLabel: pickup.label } : {}),
        ...(drop ? { dropLat: String(drop.lat), dropLng: String(drop.lng), dropLabel: drop.label } : {}),
        ...(slot.offsetMin > 0 ? { scheduledAt: scheduledTime.toISOString() } : {}),
      },
    });
  };

  const movePoint = (idx: number, dir: -1 | 1) => {
    const next = idx + dir;
    if (next < 0 || next >= routePoints.length) return;
    const copy = [...routePoints];
    const [item] = copy.splice(idx, 1);
    copy.splice(next, 0, item);
    setPoints(copy, 'custom');
  };

  const removePoint = (idx: number) => {
    if (routePoints.length <= 1) {
      setPoints([], 'custom');
      return;
    }
    setPoints(
      routePoints.filter((_, i) => i !== idx),
      'custom',
    );
  };

  const applyShortestOrder = () => {
    if (routePoints.length < 3) return;
    setPoints(shortestPoints, 'shortest');
  };

  const reverseRoute = () => {
    if (routePoints.length < 2) return;
    setPoints([...routePoints].reverse(), 'custom');
  };

  const quoteQuery = useQuery({
    queryKey: ['multistop-quote', activeCompanyId, selectedVehicle, routeKey, middleStops.map((s) => waitByStopKey[s.id] ?? 0).join(',')],
    enabled: Boolean(pickup && drop),
    staleTime: 20_000,
    queryFn: () =>
      api<MultiStopQuoteResponse>(
        `/public/rides/quote?companyId=${encodeURIComponent(activeCompanyId)}`,
        {
          method: 'POST',
          body: {
            pickup: { lat: pickup!.lat, lng: pickup!.lng, addressLabel: pickup!.label },
            drop: { lat: drop!.lat, lng: drop!.lng, addressLabel: drop!.label },
            vehicleClass: selectedVehicle,
            ...(middleStops.length
              ? {
                  stops: middleStops.map((s) => ({
                    lat: s.lat,
                    lng: s.lng,
                    addressLabel: s.label,
                    ...((waitByStopKey[s.id] ?? 0) > 0
                      ? { plannedWaitMinutes: waitByStopKey[s.id] }
                      : {}),
                  })),
                }
              : {}),
          },
        },
      ),
  });

  const canProceed = Boolean(pickup && drop);

  const handleContinue = () => {
    if (!pickup || !drop) return;
    const payloadStops = middleStops.map((s) => ({
      lat: s.lat,
      lng: s.lng,
      addressLabel: s.label,
      ...((waitByStopKey[s.id] ?? 0) > 0
        ? { plannedWaitMinutes: waitByStopKey[s.id] }
        : {}),
    }));
    router.push({
      pathname: '/ride/confirm',
      params: {
        pickupLat: String(pickup.lat),
        pickupLng: String(pickup.lng),
        pickupLabel: pickup.label || 'Pickup',
        dropLat: String(drop.lat),
        dropLng: String(drop.lng),
        dropLabel: drop.label || 'Drop',
        vehicleClass: selectedVehicle,
        ...(payloadStops.length ? { stopsJson: JSON.stringify(payloadStops) } : {}),
        ...(slot.offsetMin > 0 ? { scheduledAt: scheduledTime.toISOString() } : {}),
      },
    });
  };

  const displayLegs = useMemo(() => {
    if (!canProceed) return [];
    const serverLegs = quoteQuery.data?.legs;
    return routePoints.slice(0, -1).map((from, i) => {
      const to = routePoints[i + 1];
      const sl = Array.isArray(serverLegs) ? serverLegs[i] : undefined;
      const dist = sl ? sl.distanceKm : haversineRoadKm(from, to);
      const mins = sl ? sl.durationMin : Math.max(2, Math.round(dist * 3.5));
      return {
        index: i + 1,
        fromLabel: from.label,
        toLabel: to.label,
        distanceKm: dist,
        durationMin: mins,
      };
    });
  }, [canProceed, quoteQuery.data?.legs, routePoints]);

  const waitRatePaisePerMin = WAIT_RATE_PAISE_PER_MIN[selectedVehicle];
  const totalWaitMin = useMemo(
    () => middleStops.reduce((sum, s) => sum + (waitByStopKey[s.id] ?? 0), 0),
    [middleStops, waitByStopKey],
  );
  const estWaitFarePaise = useMemo(
    () =>
      middleStops.reduce(
        (sum, s) => sum + calcWaitEstimatePaise(waitByStopKey[s.id] ?? 0, waitRatePaisePerMin),
        0,
      ),
    [middleStops, waitByStopKey, waitRatePaisePerMin],
  );
  const fare = quoteQuery.data?.fare;
  const baseAndDistancePaise = fare
    ? Math.max(0, fare.fareSubtotalPaise - fare.extraStopFarePaise)
    : 0;
  const feesAndTaxPaise = fare ? fare.platformFeeChargePaise + fare.taxPaise : 0;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('multiStopSchedule')} subtitle="Rearrange route · Live fare by distance" />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Compact 3D Hero Strip */}
        <View style={styles.heroCard}>
          <Interactive3DIcon
            source={ASSETS_3D.services.multistop}
            size={48}
            showGlow
            glowColor="#9FFDD3"
            accessibilityLabel="Multi-stop route 3D icon"
          />
          <View style={styles.heroCopy}>
            <View style={styles.heroTitleRow}>
              <Text style={styles.heroTitle}>Smart Multi-Stop Route</Text>
              <View style={styles.liveTag}>
                <Text style={styles.liveTagText}>{middleStops.length}/3 Stops</Text>
              </View>
            </View>
            <View style={styles.pillRow}>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>₹20 / extra stop</Text>
              </View>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>5 min free wait</Text>
              </View>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>
                  ₹{(waitRatePaisePerMin / 100).toFixed(waitRatePaisePerMin % 100 === 0 ? 0 : 2)}/min after
                </Text>
              </View>
            </View>
          </View>
        </View>

        {/* Compact 2-Tab Organizer */}
        <View style={styles.tabBar} accessibilityRole="tablist">
          {(
            [
              { key: 'route', label: `Route & Stops (${routePoints.length}/5)` },
              {
                key: 'schedule',
                label: `Pickup: ${PRESET_SLOTS.find((s) => s.id === selectedSlot)?.label ?? 'Now'}`,
              },
            ] as const
          ).map((tab) => {
            const active = activeTab === tab.key;
            return (
              <Pressable
                key={tab.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setActiveTab(tab.key);
                }}
                style={[styles.tabPill, active && styles.tabPillActive]}
              >
                <Text style={[styles.tabPillText, active && styles.tabPillTextActive]} numberOfLines={1}>
                  {tab.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* 1. Compact Pickup Time Strip */}
        {activeTab === 'schedule' ? (
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.titleWithIcon}>
              <Interactive3DIcon
                source={ASSETS_3D.utility.calendar}
                size={22}
                accessibilityLabel="Schedule calendar icon"
              />
              <Text style={styles.sectionTitle}>{t('pickupTime')}</Text>
            </View>
            <View style={styles.timeMeta}>
              <Clock color={p.onSurfaceVariant} size={12} />
              <Text style={styles.timeMetaText}>
                {slot.offsetMin > 0
                  ? scheduledTime.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })
                  : 'Instant dispatch'}
              </Text>
            </View>
          </View>

          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {PRESET_SLOTS.map((pSlot) => {
              const active = selectedSlot === pSlot.id;
              return (
                <Pressable
                  key={pSlot.id}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSelectedSlot(pSlot.id);
                  }}
                  style={[styles.chip, active && styles.chipActive]}
                >
                  <Text
                    style={[styles.chipText, active && styles.chipTextActive]}
                    maxFontSizeMultiplier={1.15}
                  >
                    {pSlot.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>

          <View style={styles.repeatBlock}>
            <Text style={styles.repeatLabel}>REPEAT SCHEDULE</Text>
            <View style={styles.repeatRow}>
              {(
                [
                  { id: 'once', label: t('oneTime') },
                  { id: 'weekdays', label: t('weekdays') },
                  { id: 'daily', label: t('daily') },
                ] as const
              ).map((opt) => {
                const active = repeatMode === opt.id;
                return (
                  <Pressable
                    key={opt.id}
                    accessibilityRole="button"
                    onPress={() => {
                      void Haptics.selectionAsync().catch(() => undefined);
                      setRepeatMode(opt.id);
                    }}
                    style={[styles.repeatPill, active && styles.repeatPillActive]}
                  >
                    <Text style={[styles.repeatPillText, active && styles.repeatPillTextActive]}>
                      {opt.label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          </View>

          <View style={styles.confidenceStrip}>
            <CheckCircle2 color="#047857" size={14} strokeWidth={2.4} />
            <Text style={styles.confidenceText}>
              Pilot auto-assigned 20 min before pickup · Free cancel up to 15 min prior
            </Text>
          </View>
        </View>
        ) : null}

        {/* 2. Interactive Full-Route Timeline & Reorder */}
        {activeTab === 'route' ? (
        <>
        {/* Live Vehicle Class Selector (replaces hardcoded AUTO quote) */}
        <View style={styles.vehicleStripCard}>
          <Text style={styles.repeatLabel}>VEHICLE FOR QUOTE</Text>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.chipRow}>
            {(
              [
                { key: 'BIKE', label: 'Bike' },
                { key: 'AUTO', label: 'Auto' },
                { key: 'CAB_MINI', label: 'Cab Mini' },
                { key: 'CAB_PRIME', label: 'Cab Prime' },
                { key: 'CAB_SUV', label: 'Cab SUV' },
              ] as const
            ).map((v) => {
              const active = selectedVehicle === v.key;
              return (
                <Pressable
                  key={v.key}
                  accessibilityRole="button"
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setSelectedVehicle(v.key);
                  }}
                  style={[styles.vehChip, active && styles.vehChipActive]}
                >
                  <Interactive3DIcon
                    source={ASSETS_3D.vehicles[v.key]}
                    size={22}
                    showGlow={false}
                    haptic={false}
                  />
                  <Text
                    style={[styles.vehChipText, active && styles.vehChipTextActive]}
                    maxFontSizeMultiplier={1.15}
                  >
                    {v.label}
                  </Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.titleWithIcon}>
              <Interactive3DIcon
                source={ASSETS_3D.services.pinMap}
                size={22}
                accessibilityLabel="Route pins icon"
              />
              <Text style={styles.sectionTitle}>Route Order ({routePoints.length}/5)</Text>
            </View>

            {routePoints.length >= 2 ? (
              <View style={styles.routeTools}>
                {routePoints.length >= 3 ? (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Arrange shortest route order"
                    onPress={applyShortestOrder}
                    style={[styles.toolChip, isOptimal && styles.toolChipActive]}
                  >
                    {isOptimal ? (
                      <CheckCircle2 color="#15803D" size={12} />
                    ) : (
                      <Sparkles color={p.primary} size={12} />
                    )}
                    <Text style={[styles.toolChipText, isOptimal && styles.toolChipTextOptimal]}>
                      {isOptimal ? 'Optimal' : `Save ${savingsKm.toFixed(1)} km`}
                    </Text>
                  </Pressable>
                ) : null}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Reverse trip order"
                  onPress={reverseRoute}
                  style={styles.toolChip}
                >
                  <ArrowUpDown color={p.onSurface} size={12} />
                  <Text style={styles.toolChipText}>Flip</Text>
                </Pressable>
              </View>
            ) : null}
          </View>

          {routePoints.length >= 3 && !isOptimal && savingsKm >= 0.15 ? (
            <Pressable
              accessibilityRole="button"
              onPress={applyShortestOrder}
              style={styles.savingsBanner}
            >
              <Sparkles color="#B45309" size={13} />
              <Text style={styles.savingsText}>
                Custom order adds ~{savingsKm.toFixed(1)} km. Tap to switch to shortest route.
              </Text>
            </Pressable>
          ) : null}

          {!hasPickup ? (
            <Pressable accessibilityRole="button" onPress={() => openPicker('pickup')} style={styles.emptyPointRow}>
              <Interactive3DIcon
                source={ASSETS_3D.mascot.location}
                size={36}
                accessibilityLabel="Pick location mascot"
              />
              <View style={styles.pointCopy}>
                <Text style={styles.pointLabel}>START · PICKUP</Text>
                <Text style={styles.pointPlaceholder}>Tap to pick starting point on map</Text>
              </View>
              <MapPin color={p.primary} size={16} />
            </Pressable>
          ) : null}

          {routePoints.map((pt, idx) => {
            const isStart = idx === 0;
            const isEnd = idx === routePoints.length - 1 && routePoints.length >= 2;
            const dotBg = isStart ? '#16A34A' : isEnd ? '#111827' : '#EA580C';
            const badgeText = isStart ? 'S' : isEnd ? 'E' : String(idx);
            const editTarget = () => {
              if (isStart) return openPicker('pickup');
              if (isEnd) return openPicker('drop');
              return openPicker('drop', String(idx - 1));
            };

            return (
              <View key={`${pt.id}_${idx}`} style={styles.timelineItem}>
                {/* Left connector rail */}
                <View style={styles.railCol}>
                  <View style={[styles.nodeBadge, { backgroundColor: dotBg }]}>
                    <Text style={styles.nodeBadgeText}>{badgeText}</Text>
                  </View>
                  {idx < routePoints.length - 1 ? <View style={styles.railLine} /> : null}
                </View>

                {/* Tight node card + optional per-stop wait chips */}
                <View style={[styles.nodeCard, isStart && styles.nodeCardStart, isEnd && styles.nodeCardEnd]}>
                  <View style={styles.nodeCardInner}>
                    <View style={styles.nodeTopRow}>
                      <Pressable accessibilityRole="button" onPress={editTarget} style={styles.nodeMain}>
                        <View style={styles.nodeMetaRow}>
                          <Text style={styles.pointLabel}>{roleLabel(idx, routePoints.length)}</Text>
                          {!isStart && !isEnd ? (
                            <Text style={styles.feeMiniTag}>
                              +₹{EXTRA_STOP_FEE_PAISE / 100}
                              {(waitByStopKey[pt.id] ?? 0) > FREE_WAIT_MIN
                                ? ` · wait +${formatInrPaise(calcWaitEstimatePaise(waitByStopKey[pt.id] ?? 0, waitRatePaisePerMin))}`
                                : ''}
                            </Text>
                          ) : null}
                        </View>
                        <Text style={styles.pointValue} numberOfLines={1}>
                          {pt.label}
                        </Text>
                      </Pressable>

                      <View style={styles.stopActions}>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Move ${pt.label} up`}
                          onPress={() => movePoint(idx, -1)}
                          disabled={idx === 0}
                          style={[styles.iconBtn, idx === 0 && styles.disabledBtn]}
                        >
                          <ArrowUp color={p.onSurface} size={13} />
                        </Pressable>
                        <Pressable
                          accessibilityRole="button"
                          accessibilityLabel={`Move ${pt.label} down`}
                          onPress={() => movePoint(idx, 1)}
                          disabled={idx === routePoints.length - 1}
                          style={[styles.iconBtn, idx === routePoints.length - 1 && styles.disabledBtn]}
                        >
                          <ArrowDown color={p.onSurface} size={13} />
                        </Pressable>
                        {!isStart || routePoints.length > 2 ? (
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Remove ${pt.label}`}
                            onPress={() => removePoint(idx)}
                            style={styles.iconBtn}
                          >
                            <Trash2 color="#DC2626" size={13} />
                          </Pressable>
                        ) : null}
                      </View>
                    </View>

                    {!isStart && !isEnd ? (
                      <View style={styles.waitRow}>
                        <Text style={styles.waitLabel}>Wait:</Text>
                        {WAIT_OPTIONS.map((mins) => {
                          const cur = waitByStopKey[pt.id] ?? 0;
                          const active = cur === mins;
                          return (
                            <Pressable
                              key={mins}
                              accessibilityRole="button"
                              onPress={() => {
                                void Haptics.selectionAsync().catch(() => undefined);
                                setWaitByStopKey((prev) => ({ ...prev, [pt.id]: mins }));
                              }}
                              style={[styles.waitChip, active && styles.waitChipActive]}
                            >
                              <Text style={[styles.waitChipText, active && styles.waitChipTextActive]}>
                                {mins === 0 ? '≤5m Free' : `${mins}m`}
                              </Text>
                            </Pressable>
                          );
                        })}
                      </View>
                    ) : null}
                  </View>
                </View>
              </View>
            );
          })}

          {/* Compact Add Actions */}
          <View style={styles.addActionsRow}>
            {hasPickup && middleStops.length < 3 ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => openPicker('drop', 'new')}
                style={[styles.addStopBtn, { flex: 1 }]}
              >
                <Plus color={p.primary} size={14} />
                <Text style={styles.addStopText}>Add Stop ({middleStops.length}/3)</Text>
              </Pressable>
            ) : null}

            {!hasDrop && hasPickup ? (
              <Pressable
                accessibilityRole="button"
                onPress={() => openPicker('drop')}
                style={[styles.addDropBtn, { flex: 1 }]}
              >
                <MapPin color="#FFFFFF" size={14} />
                <Text style={styles.addDropText}>Set Final Drop</Text>
              </Pressable>
            ) : null}
          </View>
        </View>

        {/* 3. Live Multi-Stop Estimate Card */}
        {canProceed ? (
          <View style={styles.estimateCard}>
            <View style={styles.estimateHeader}>
              <View style={styles.titleWithIcon}>
                <Interactive3DIcon
                  source={ASSETS_3D.vehicles[selectedVehicle]}
                  size={34}
                  accessibilityLabel={`${selectedVehicle} estimate 3D icon`}
                />
                <View>
                  <Text style={styles.sectionTitle}>Live Multi-Stop Estimate</Text>
                  <Text style={styles.estimateSub}>
                    {orderMode === 'shortest' ? 'Shortest distance order' : 'Your custom order'} ·{' '}
                    {selectedVehicle === 'BIKE'
                      ? 'Bike'
                      : selectedVehicle === 'AUTO'
                        ? 'Auto'
                        : selectedVehicle === 'CAB_MINI'
                          ? 'Cab Mini'
                          : selectedVehicle === 'CAB_PRIME'
                            ? 'Cab Prime'
                            : 'Cab SUV'}
                  </Text>
                </View>
              </View>
              {quoteQuery.isFetching ? (
                <ActivityIndicator size="small" color={p.primary} />
              ) : quoteQuery.data ? (
                <Text style={styles.heroPrice}>
                  {formatInrPaise(quoteQuery.data.fare.totalChargePaise + estWaitFarePaise)}
                </Text>
              ) : null}
            </View>

            {/* Summary KPI row */}
            <View style={styles.kpiRow}>
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>DISTANCE</Text>
                <Text style={styles.kpiVal}>
                  {(quoteQuery.data?.distanceKm ?? currentEstKm).toFixed(1)} km
                </Text>
              </View>
              <View style={styles.kpiDivider} />
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>EST. TIME</Text>
                <Text style={styles.kpiVal}>
                  {(quoteQuery.data?.durationMin ?? Math.max(4, Math.round(currentEstKm * 3.5))) + totalWaitMin} min
                </Text>
              </View>
              <View style={styles.kpiDivider} />
              <View style={styles.kpiBox}>
                <Text style={styles.kpiLabel}>LEGS</Text>
                <Text style={styles.kpiVal}>{displayLegs.length}</Text>
              </View>
            </View>

            {/* Ordered leg breakdown */}
            <View style={styles.legsBox}>
              {displayLegs.map((leg) => (
                <View key={`leg_${leg.index}`} style={styles.legRow}>
                  <View style={styles.legBadge}>
                    <Route color={p.primary} size={11} />
                  </View>
                  <Text style={styles.legRoute} numberOfLines={1}>
                    {leg.fromLabel} → {leg.toLabel}
                  </Text>
                  <Text style={styles.legMetric}>
                    {leg.distanceKm.toFixed(1)} km · {leg.durationMin}m
                  </Text>
                </View>
              ))}
            </View>

            {/* Fare breakdown */}
            {fare ? (
              <View style={styles.fareRows}>
                {estWaitFarePaise > 0 ? (
                  <View style={styles.kvRow}>
                    <Text style={styles.kvLabel}>
                      Est. Stop Wait ({totalWaitMin}m · GPS metered)
                    </Text>
                    <Text style={styles.kvVal}>{formatInrPaise(estWaitFarePaise)}</Text>
                  </View>
                ) : null}
                <View style={styles.kvRow}>
                  <Text style={styles.kvLabel}>Base & Distance Fare</Text>
                  <Text style={styles.kvVal}>{formatInrPaise(baseAndDistancePaise)}</Text>
                </View>
                {fare.extraStopFarePaise > 0 ? (
                  <View style={styles.kvRow}>
                    <Text style={styles.kvLabel}>Extra Stops ({middleStops.length} × ₹20)</Text>
                    <Text style={styles.kvVal}>{formatInrPaise(fare.extraStopFarePaise)}</Text>
                  </View>
                ) : null}
                {feesAndTaxPaise > 0 ? (
                  <View style={styles.kvRow}>
                    <Text style={styles.kvLabel}>Platform Fee & Taxes</Text>
                    <Text style={styles.kvVal}>{formatInrPaise(feesAndTaxPaise)}</Text>
                  </View>
                ) : null}
                <View style={styles.fareDivider} />
                <View style={styles.kvRow}>
                  <Text style={styles.kvTotalLabel}>Estimated Auto Total</Text>
                  <Text style={styles.kvTotalVal}>{formatInrPaise(fare.totalChargePaise)}</Text>
                </View>
              </View>
            ) : (
              <Text style={styles.hint}>Calculating exact zone fare…</Text>
            )}
            <Text style={styles.compareNote}>
              Compare Scooty, Bike, Auto & Cab fares for this exact route order on the next screen.
            </Text>
          </View>
        ) : null}
        </>
        ) : null}
      </ScrollView>

      {/* Sticky Compact Bottom Action Bar */}
      <View style={styles.footer}>
        <View style={styles.footerMeta}>
          <Text style={styles.footerTop}>
            {canProceed
              ? `${(quoteQuery.data?.distanceKm ?? currentEstKm).toFixed(1)} km · ${displayLegs.length} leg${displayLegs.length === 1 ? '' : 's'}`
              : 'Pick start & drop'}
          </Text>
          <Text style={styles.footerSub} numberOfLines={1}>
            {quoteQuery.data
              ? `Est. ${formatInrPaise(quoteQuery.data.fare.totalChargePaise + estWaitFarePaise)} · ${
                  selectedVehicle === 'BIKE'
                    ? 'Bike'
                    : selectedVehicle === 'AUTO'
                      ? 'Auto'
                      : selectedVehicle === 'CAB_MINI'
                        ? 'Cab Mini'
                        : selectedVehicle === 'CAB_PRIME'
                          ? 'Cab Prime'
                          : 'Cab SUV'
                }`
              : 'Live fare ready'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!canProceed}
          onPress={() => {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
            handleContinue();
          }}
          style={({ pressed }) => [styles.cta, !canProceed && styles.disabled, pressed && { opacity: 0.88 }]}
        >
          <Text style={styles.ctaText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
            {t('compareVehicles')}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { paddingHorizontal: 12, paddingTop: 6, gap: 8, paddingBottom: 16 },

  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#051610',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.22)',
    borderRadius: radii.lg,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  heroCopy: { flex: 1, gap: 5 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#FFFFFF' },
  liveTag: {
    backgroundColor: 'rgba(159, 253, 211, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.34)',
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: radii.full,
  },
  liveTagText: { fontFamily: fonts.extrabold, fontSize: 9.5, color: '#9FFDD3' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  miniPill: {
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderRadius: radii.full,
    paddingHorizontal: 7,
    paddingVertical: 2,
  },
  miniPillText: { fontFamily: fonts.bold, fontSize: 9.5, color: '#D1FAE5' },

  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  titleWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 13.5, color: p.onBackground },
  timeMeta: { flexDirection: 'row', alignItems: 'center', gap: 3 },
  timeMetaText: { fontFamily: fonts.semibold, fontSize: 11, color: p.onSurfaceVariant },
  tabBar: {
    flexDirection: 'row',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.full,
    padding: 4,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    gap: 4,
  },
  tabPill: {
    flex: 1,
    minHeight: 36,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  tabPillActive: {
    backgroundColor: p.primary,
  },
  tabPillText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: p.onSurfaceVariant,
    fontVariant: ['tabular-nums'],
  },
  tabPillTextActive: {
    color: p.onPrimary,
  },

  chipRow: { gap: 6, paddingVertical: 1 },
  chip: {
    height: 32,
    paddingHorizontal: 11,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'transparent',
  },
  chipActive: { backgroundColor: p.primary, borderColor: p.primary },
  chipText: { fontSize: 12, color: p.onSurface, fontWeight: '600' },
  chipTextActive: { color: p.onPrimary },

  routeTools: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  toolChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  toolChipActive: { backgroundColor: '#DCFCE7', borderColor: '#86EFAC' },
  toolChipText: { fontSize: 11, fontWeight: '700', color: p.onSurface },
  toolChipTextOptimal: { color: '#15803D' },

  savingsBanner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FEF3C7',
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
  },
  savingsText: { flex: 1, fontSize: 11, fontWeight: '700', color: '#92400E' },

  emptyPointRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    padding: 8,
    borderRadius: radii.sm,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: p.primary,
  },
  pointCopy: { flex: 1 },
  pointLabel: { fontSize: 9.5, fontWeight: '800', color: p.onSurfaceVariant, letterSpacing: 0.4 },
  pointValue: { fontSize: 12.5, fontWeight: '700', color: p.onBackground },
  pointPlaceholder: { fontSize: 12.5, color: p.outline },

  timelineItem: { flexDirection: 'row', alignItems: 'stretch', gap: 8 },
  railCol: { width: 22, alignItems: 'center' },
  nodeBadge: { width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', marginTop: 10 },
  nodeBadgeText: { fontSize: 10, fontWeight: '900', color: '#FFFFFF' },
  railLine: { width: 2, flex: 1, backgroundColor: '#E5E7EB', marginTop: 2, marginBottom: -8 },

  nodeCard: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 6,
    borderRadius: radii.sm,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  nodeCardStart: { backgroundColor: '#F0FDF4', borderColor: '#BBF7D0' },
  nodeCardEnd: { backgroundColor: '#F8FAFC', borderColor: '#CBD5E1' },
  nodeMain: { flex: 1, gap: 1 },
  nodeMetaRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  feeMiniTag: {
    fontSize: 9.5,
    fontWeight: '800',
    color: '#9A3412',
    backgroundColor: '#FFEDD5',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  stopActions: { flexDirection: 'row', gap: 3 },
  iconBtn: {
    width: 26,
    height: 26,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#E5E7EB',
  },
  disabledBtn: { opacity: 0.3 },

  addActionsRow: { flexDirection: 'row', gap: 6, marginTop: 2 },
  addStopBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 36,
    borderRadius: radii.sm,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: p.primary,
    backgroundColor: p.surfaceContainerLow,
  },
  addStopText: { fontSize: 12, fontWeight: '700', color: p.primary },
  addDropBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    height: 36,
    borderRadius: radii.sm,
    backgroundColor: '#111827',
  },
  addDropText: { fontSize: 12, fontWeight: '700', color: '#FFFFFF' },

  estimateCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.md,
    padding: 10,
    gap: 8,
    borderWidth: 1,
    borderColor: p.primary + '33',
  },
  estimateHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  estimateSub: { fontSize: 10.5, fontWeight: '600', color: p.onSurfaceVariant },
  heroPrice: { fontSize: 18, fontWeight: '900', color: p.primary, fontVariant: ['tabular-nums'] },

  kpiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.sm,
    paddingVertical: 7,
  },
  kpiBox: { flex: 1, alignItems: 'center', gap: 1 },
  kpiLabel: { fontSize: 9, fontWeight: '800', color: p.onSurfaceVariant, letterSpacing: 0.4 },
  kpiVal: { fontSize: 13, fontWeight: '800', color: p.onBackground, fontVariant: ['tabular-nums'] },
  kpiDivider: { width: 1, height: 22, backgroundColor: p.surfaceContainerHigh },

  legsBox: {
    backgroundColor: '#FAFAFA',
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    gap: 5,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
  },
  legRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legBadge: {
    width: 18,
    height: 18,
    borderRadius: 9,
    backgroundColor: '#FFEDD5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  legRoute: { flex: 1, fontSize: 11.5, fontWeight: '600', color: p.onBackground },
  legMetric: { fontSize: 11, fontWeight: '700', color: p.onSurfaceVariant, fontVariant: ['tabular-nums'] },

  fareRows: { gap: 4, paddingTop: 2 },
  kvRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  kvLabel: { fontSize: 11.5, color: p.onSurfaceVariant },
  kvVal: { fontSize: 11.5, fontWeight: '700', color: p.onBackground, fontVariant: ['tabular-nums'] },
  fareDivider: { height: 1, backgroundColor: p.surfaceContainerHigh, marginVertical: 2 },
  kvTotalLabel: { fontSize: 13, fontWeight: '800', color: p.onBackground },
  kvTotalVal: { fontSize: 15, fontWeight: '900', color: p.primary, fontVariant: ['tabular-nums'] },
  hint: { fontSize: 11.5, color: p.onSurfaceVariant },
  compareNote: { fontSize: 10.5, color: p.onSurfaceVariant, lineHeight: 14 },

  footer: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: p.surfaceContainerHigh,
    backgroundColor: p.surfaceContainerLowest,
  },
  footerMeta: { gap: 1 },
  footerTop: { fontFamily: fonts.extrabold, fontSize: 12.5, color: p.onBackground, fontVariant: ['tabular-nums'] },
  footerSub: { fontFamily: fonts.semibold, fontSize: 11, color: p.primary, fontVariant: ['tabular-nums'] },
  cta: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    height: 44,
    paddingHorizontal: 18,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaText: { color: p.onPrimary, fontFamily: fonts.extrabold, fontSize: 13 },
  disabled: { opacity: 0.45 },
  repeatBlock: { gap: 6, marginTop: 4 },
  repeatLabel: {
    fontSize: 10,
    fontWeight: '800',
    color: p.onSurfaceVariant,
    letterSpacing: 0.8,
  },
  repeatRow: { flexDirection: 'row', gap: 6 },
  repeatPill: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  repeatPillActive: { backgroundColor: p.primary, borderColor: p.primary },
  repeatPillText: { fontSize: 11.5, fontWeight: '700', color: p.onSurfaceVariant },
  repeatPillTextActive: { color: p.onPrimary },
  confidenceStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    marginTop: 4,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  confidenceText: { flex: 1, fontSize: 11, fontWeight: '600', color: '#065F46', lineHeight: 15 },
  vehicleStripCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    paddingHorizontal: 12,
    paddingVertical: 10,
    gap: 7,
  },
  vehChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  vehChipActive: {
    backgroundColor: '#ECFDF5',
    borderColor: p.primary,
    borderWidth: 1.5,
  },
  vehChipText: { fontSize: 11.5, fontWeight: '700', color: p.onSurface },
  vehChipTextActive: { color: p.primary, fontWeight: '800' },
  nodeCardInner: { flex: 1, gap: 6 },
  nodeTopRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  waitRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
    gap: 5,
    paddingTop: 4,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: p.outlineVariant,
  },
  waitLabel: { fontSize: 10, fontWeight: '800', color: p.onSurfaceVariant },
  waitChip: {
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: radii.full,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.outlineVariant,
  },
  waitChipActive: {
    backgroundColor: '#FFF7ED',
    borderColor: '#EA580C',
  },
  waitChipText: { fontSize: 10, fontWeight: '700', color: p.onSurfaceVariant },
  waitChipTextActive: { color: '#C2410C', fontWeight: '800' },
});
