import { useMutation, useQueries, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowLeft,
  ArrowRight,
  Banknote,
  Package,
  Pencil,
  Plus,
  QrCode,
  ShieldCheck,
  Sparkles,
  Ticket,
  User,
  Zap,
} from 'lucide-react-native';
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import {
  Animated as RNAnimated,
  type GestureResponderEvent,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from 'react-native';
import MapView, { Marker, Polyline, UrlTile } from 'react-native-maps';
import { getMapTileUrlTemplate } from '../../services/mapsProvider';
import Animated, {
  Easing,
  FadeInDown,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  formatInrPaise,
  RIDE_VEHICLE_CLASSES,
  type RideVehicleClass,
} from '../../../../wheelhouse-shared';
import { api, DEFAULT_COMPANY_ID, newIdempotencyKey } from '../../api/client';
import { playAlert } from '../../lib/alertEngine';
import { formatScheduledAt } from '../../lib/scheduled-view';
import { useI18n } from '../../lib/i18n';
import { useSession } from '../../auth/SessionContext';
import { DriverMarker } from '../../components/DriverMarker';
import { FareSummaryCard } from '../../components/fare/FareSlabBreakdown';
import { NoticeModal } from '../../components/NoticeModal';
import { SkeletonBlock } from '../../components/Skeleton';
import { ASSETS_3D } from '../../constants/assets3d';
import { saveRideOtp } from '../../storage/otpStore';
import {
  quoteDiscountLabel,
  quoteDiscountPaise,
  quotePassHint,
  quotePayablePaise,
} from '../../lib/quote-view';
import { colors, fonts, radii, spacing } from '../../theme/tokens';

type QuoteResponse = {
  quoteToken: string;
  vehicleClass: RideVehicleClass;
  distanceKm: number;
  durationMin: number;
  approximate: boolean;
  platformFeeWaived?: boolean;
  passApplied?: boolean;
  passAvailable?: boolean;
  passPricePaise?: number;
  passMonthlyCapRides?: number;
  cashbackAppliedPaise?: number;
  discountAppliedPaise?: number;
  discountRuleLabel?: string;
  savingsLines?: { code?: string; label?: string; amountPaise?: number }[];
  payableTotalPaise?: number;
  cashbackWalletId?: string;
  allowedPaymentModes: string[];
  bookingPaymentMode?: string;
  split?: Record<string, any> | null;
  fareBreakdown?: Record<string, any> | null;
  fare: {
    fareSubtotalPaise: number;
    platformFeeChargePaise: number;
    taxPaise: number;
    totalChargePaise: number;
  };
};

type CreateRideResponse = {
  rideId: string;
  status: string;
  pickupOtp?: string;
  dropOtp?: string;
};

type FilterId = 'all' | 'fastest' | 'comfort' | 'spacious';

type FleetSeed = {
  latOffset: number;
  lngOffset: number;
  dirLat: number;
  dirLng: number;
  phase: number;
  speed: number;
};

const VEHICLE_IMAGES: Record<RideVehicleClass, number> = {
  SCOOTY: require('../../../assets/vehicles/bike.png'),
  BIKE_LITE: require('../../../assets/vehicles/bike.png'),
  BIKE: require('../../../assets/vehicles/bike.png'),
  E_AUTO: require('../../../assets/vehicles/auto.png'),
  AUTO: require('../../../assets/vehicles/auto.png'),
  CAB_ECONOMY: require('../../../assets/vehicles/cab-mini.png'),
  CAB_MINI: require('../../../assets/vehicles/cab-mini.png'),
  CAB_PRIME: require('../../../assets/vehicles/cab-prime.png'),
  CAB_SUV: require('../../../assets/vehicles/cab-suv.png'),
};

const VEHICLE_META: Record<
  RideVehicleClass,
  {
    label: string;
    plural: string;
    subtitle: string;
    seats: number;
    etaMin: number;
    category: FilterId;
    badge?: 'FASTEST' | 'POPULAR' | 'SPACIOUS';
  }
> = {
  SCOOTY: {
    label: 'Scooty',
    plural: 'Scooties',
    subtitle: 'Easy solo scooter ride',
    seats: 1,
    etaMin: 2,
    category: 'fastest',
  },
  BIKE_LITE: {
    label: 'Bike Lite',
    plural: 'Bike Lites',
    subtitle: 'Lowest fare solo ride',
    seats: 1,
    etaMin: 3,
    category: 'fastest',
  },
  BIKE: {
    label: 'Bike',
    plural: 'Bikes',
    subtitle: 'Beat traffic quickly',
    seats: 1,
    etaMin: 2,
    category: 'fastest',
    badge: 'FASTEST',
  },
  E_AUTO: {
    label: 'E-Auto',
    plural: 'E-Autos',
    subtitle: 'Quiet electric auto',
    seats: 3,
    etaMin: 3,
    category: 'fastest',
  },
  AUTO: {
    label: 'Auto',
    plural: 'Autos',
    subtitle: 'Everyday open ride',
    seats: 3,
    etaMin: 3,
    category: 'fastest',
  },
  CAB_ECONOMY: {
    label: 'Cab Economy',
    plural: 'Cab Economies',
    subtitle: 'Value compact cab',
    seats: 4,
    etaMin: 4,
    category: 'comfort',
  },
  CAB_MINI: {
    label: 'Cab Mini',
    plural: 'Cab Minis',
    subtitle: 'Compact AC hatchback',
    seats: 4,
    etaMin: 4,
    category: 'comfort',
  },
  CAB_PRIME: {
    label: 'Cab Prime',
    plural: 'Cab Primes',
    subtitle: 'Top-rated AC sedan',
    seats: 4,
    etaMin: 4,
    category: 'comfort',
    badge: 'POPULAR',
  },
  CAB_SUV: {
    label: 'Cab XL',
    plural: 'Cab XLs',
    subtitle: 'Roomy SUV for groups',
    seats: 6,
    etaMin: 6,
    category: 'spacious',
    badge: 'SPACIOUS',
  },
};

const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'fastest', label: 'Fastest' },
  { id: 'comfort', label: 'Comfort' },
  { id: 'spacious', label: 'XL' },
];

const FLEET_COUNTS: Record<RideVehicleClass, number> = {
  SCOOTY: 6,
  BIKE_LITE: 5,
  BIKE: 7,
  E_AUTO: 5,
  AUTO: 6,
  CAB_ECONOMY: 5,
  CAB_MINI: 5,
  CAB_PRIME: 5,
  CAB_SUV: 4,
};

function buildFleetSeeds(vehicleClass: RideVehicleClass): FleetSeed[] {
  const count = FLEET_COUNTS[vehicleClass] ?? 5;
  const classShift = RIDE_VEHICLE_CLASSES.indexOf(vehicleClass) * 0.9;
  return Array.from({ length: count }).map((_, i) => {
    const angle = ((i * 360) / count + classShift * 28) * (Math.PI / 180);
    const radius = 0.0032 + (i % 3) * 0.0024;
    // Corridor vector roughly perpendicular to the radial line so cars glide along roads instead of spinning.
    const tangentAngle = angle + (i % 2 === 0 ? Math.PI / 2 : -Math.PI / 2) + (i % 3 - 1) * 0.25;
    return {
      latOffset: Math.sin(angle) * radius,
      lngOffset: Math.cos(angle) * radius,
      dirLat: Math.sin(tangentAngle),
      dirLng: Math.cos(tangentAngle),
      phase: i * 1.15 + classShift,
      speed: 0.28 + (i % 3) * 0.07,
    };
  });
}

function formatDropClock(baseMs: number, durationMin: number): string {
  const etaDate = new Date(baseMs + Math.max(5, Math.round(durationMin)) * 60_000);
  return etaDate.toLocaleTimeString('en-IN', {
    hour: 'numeric',
    minute: '2-digit',
    hour12: true,
  });
}

type TrafficLevel = 'Heavy' | 'Moderate' | 'Clear';

type RideRecommendation = {
  bestClass: RideVehicleClass;
  fastestClass: RideVehicleClass;
  cheapestClass: RideVehicleClass;
  comfortClass: RideVehicleClass;
  trafficLevel: TrafficLevel;
  speedKmh: number;
  reason: string;
};

/**
 * Deterministic multi-factor ride scorer using live route quote metrics
 * (average speed / traffic density, trip distance, pickup ETA, peak hour, fare).
 */
function computeRideRecommendation(
  quotes: Map<RideVehicleClass, QuoteResponse>,
  baseTimeMs: number,
): RideRecommendation | null {
  const entries = RIDE_VEHICLE_CLASSES.map((cls) => ({
    cls,
    q: quotes.get(cls),
    meta: VEHICLE_META[cls],
  })).filter((e): e is { cls: RideVehicleClass; q: QuoteResponse; meta: (typeof VEHICLE_META)[RideVehicleClass] } => Boolean(e.q));

  if (entries.length === 0) return null;

  const ref = entries[0].q;
  const distKm = Math.max(0.5, ref.distanceKm);
  const durHr = Math.max(ref.durationMin / 60, 0.05);
  const speedKmh = Math.round(distKm / durHr);
  const trafficLevel: TrafficLevel =
    speedKmh < 18 ? 'Heavy' : speedKmh < 30 ? 'Moderate' : 'Clear';

  const hour = new Date(baseTimeMs).getHours();
  const isPeak = (hour >= 8 && hour <= 11) || (hour >= 17 && hour <= 21);

  const minFare = Math.min(...entries.map((e) => quotePayablePaise(e.q)));
  const maxFare = Math.max(...entries.map((e) => quotePayablePaise(e.q)));
  const fareSpan = Math.max(1, maxFare - minFare);

  const minEta = Math.min(...entries.map((e) => e.meta.etaMin));
  const maxEta = Math.max(...entries.map((e) => e.meta.etaMin));
  const etaSpan = Math.max(1, maxEta - minEta);

  // Agility & comfort baselines per class (0..1)
  const agility: Record<RideVehicleClass, number> = {
    SCOOTY: 0.96,
    BIKE_LITE: 0.98,
    BIKE: 1.0,
    E_AUTO: 0.76,
    AUTO: 0.78,
    CAB_ECONOMY: 0.5,
    CAB_MINI: 0.48,
    CAB_PRIME: 0.45,
    CAB_SUV: 0.3,
  };
  const comfort: Record<RideVehicleClass, number> = {
    SCOOTY: 0.28,
    BIKE_LITE: 0.22,
    BIKE: 0.25,
    E_AUTO: 0.56,
    AUTO: 0.5,
    CAB_ECONOMY: 0.68,
    CAB_MINI: 0.76,
    CAB_PRIME: 0.92,
    CAB_SUV: 1.0,
  };

  // Dynamic weights adapt to real road traffic & trip length
  const wTraffic = trafficLevel === 'Heavy' ? 0.38 : trafficLevel === 'Moderate' ? 0.22 : 0.1;
  const wComfort = distKm >= 12 ? 0.38 : distKm >= 5 ? 0.24 : 0.1;
  const wValue = trafficLevel === 'Heavy' ? 0.22 : 0.28;
  const wEta = isPeak ? 0.2 : 0.16;

  let best = entries[0];
  let bestScore = -1;

  for (const e of entries) {
    const valueScore = 1 - (quotePayablePaise(e.q) - minFare) / fareSpan;
    const etaScore = 1 - (e.meta.etaMin - minEta) / etaSpan;
    const passBonus = e.q.platformFeeWaived ? 0.04 : 0;
    const score =
      agility[e.cls] * wTraffic +
      comfort[e.cls] * wComfort +
      valueScore * wValue +
      etaScore * wEta +
      passBonus;
    if (score > bestScore) {
      bestScore = score;
      best = e;
    }
  }

  const fastest = [...entries].sort((a, b) => a.meta.etaMin - b.meta.etaMin)[0].cls;
  const cheapest = [...entries].sort(
    (a, b) => quotePayablePaise(a.q) - quotePayablePaise(b.q),
  )[0].cls;
  const mostComfy = [...entries].sort((a, b) => comfort[b.cls] - comfort[a.cls])[0].cls;

  let reason = '';
  if (
    trafficLevel === 'Heavy' &&
    (best.cls === 'SCOOTY' ||
      best.cls === 'BIKE_LITE' ||
      best.cls === 'BIKE' ||
      best.cls === 'E_AUTO' ||
      best.cls === 'AUTO')
  ) {
    reason = `Heavy traffic (${speedKmh} km/h) · cuts wait`;
  } else if (distKm >= 10) {
    reason = `${distKm.toFixed(1)} km trip · AC comfort & value`;
  } else if (trafficLevel === 'Clear' && distKm >= 5) {
    reason = `Clear road (${speedKmh} km/h) · smooth ride`;
  } else if (best.cls === cheapest) {
    reason = `Lowest fare for ${distKm.toFixed(1)} km${isPeak ? ' · peak' : ''}`;
  } else {
    reason = `Best balance of time & ₹/km`;
  }

  return {
    bestClass: best.cls,
    fastestClass: fastest,
    cheapestClass: cheapest,
    comfortClass: mostComfy,
    trafficLevel,
    speedKmh,
    reason,
  };
}

function friendlyBookingError(raw: string): { title: string; message: string } {
  const lower = raw.toLowerCase();
  if (lower.includes('another company') || lower.includes('workspace') || lower.includes('company')) {
    return {
      title: 'Refresh fare quote',
      message: 'Your fare quote expired or switched workspace. Tap Refresh to get the latest price and book.',
    };
  }
  if (lower.includes('expired')) {
    return {
      title: 'Quote expired',
      message: 'Prices refresh every 5 minutes. Tap Refresh to lock in a fresh fare.',
    };
  }
  if (lower.includes('zone') || lower.includes('outside') || lower.includes('serviceable')) {
    return {
      title: 'Outside service area',
      message: 'We do not operate between these points yet. Try choosing a nearby pickup or drop location.',
    };
  }
  return {
    title: 'Could not book ride',
    message: raw || 'Something went wrong while booking your ride. Please try again.',
  };
}

function LivePulseDot() {
  const scale = useSharedValue(1);
  const opacity = useSharedValue(0.7);

  useEffect(() => {
    scale.value = withRepeat(
      withSequence(
        withTiming(1.9, { duration: 1100, easing: Easing.out(Easing.ease) }),
        withTiming(1, { duration: 100 }),
      ),
      -1,
      false,
    );
    opacity.value = withRepeat(
      withSequence(
        withTiming(0, { duration: 1100, easing: Easing.out(Easing.ease) }),
        withTiming(0.7, { duration: 100 }),
      ),
      -1,
      false,
    );
  }, [scale, opacity]);

  const pulseStyle = useAnimatedStyle(() => ({
    transform: [{ scale: scale.value }],
    opacity: opacity.value,
  }));

  return (
    <View style={styles.liveDotWrap}>
      <Animated.View style={[styles.liveDotPulse, pulseStyle]} />
      <View style={styles.liveDotCore} />
    </View>
  );
}

function VehicleSkeletonCard() {
  return (
    <View style={styles.skeletonCard}>
      <SkeletonBlock width={48} height={35} radius={9} />
      <View style={styles.skeletonBody}>
        <SkeletonBlock width="40%" height={12} radius={5} />
        <SkeletonBlock width="64%" height={10} radius={5} />
      </View>
      <View style={styles.skeletonRight}>
        <SkeletonBlock width={44} height={14} radius={5} />
        <SkeletonBlock width={30} height={9} radius={4} />
      </View>
    </View>
  );
}

interface VehicleRowProps {
  cls: RideVehicleClass;
  idx: number;
  active: boolean;
  isBestPick: boolean;
  quote: QuoteResponse | undefined;
  baseTimeMs: number;
  isLast: boolean;
  onSelect: (cls: RideVehicleClass) => void;
}

const VehicleRow = memo(function VehicleRow({
  cls,
  idx,
  active,
  isBestPick,
  quote: q,
  baseTimeMs,
  isLast,
  onSelect,
}: VehicleRowProps) {
  const meta = VEHICLE_META[cls];
  const lift = useSharedValue(active ? 1 : 0);

  useEffect(() => {
    lift.value = withSpring(active ? 1 : 0, {
      damping: 16,
      stiffness: 260,
      mass: 0.7,
    });
  }, [active, lift]);

  const vehicleAnimStyle = useAnimatedStyle(() => ({
    transform: [
      { translateY: -2.5 * lift.value },
      { scale: 1 + 0.1 * lift.value },
    ],
  }));

  const tagLabel = isBestPick
    ? 'Best pick'
    : meta.badge === 'FASTEST'
      ? 'Fastest'
      : meta.badge === 'POPULAR'
        ? 'Popular'
        : meta.badge === 'SPACIOUS'
          ? 'XL'
          : null;
  const tagTone =
    isBestPick || meta.badge === 'FASTEST'
      ? 'emerald'
      : meta.badge === 'POPULAR'
        ? 'amber'
        : 'indigo';

  return (
    <Animated.View entering={FadeInDown.delay(idx * 30).duration(200)}>
      <Pressable
        accessibilityRole="radio"
        accessibilityState={{ checked: active }}
        onPress={() => onSelect(cls)}
        style={({ pressed }) => [
          styles.vehicleRow,
          active && styles.vehicleRowActive,
          pressed && styles.cardPressed,
        ]}
      >
        {active ? <View style={styles.activeAccentBar} /> : null}

        {/* Free-floating 3D vehicle stage with spring lift */}
        <View style={styles.imgStage}>
          <View style={[styles.floorShadow, active && styles.floorShadowActive]} />
          <Animated.View style={vehicleAnimStyle}>
            <Image
              source={VEHICLE_IMAGES[cls]}
              style={styles.vehicleImg}
              contentFit="contain"
              transition={150}
            />
          </Animated.View>
        </View>

        {/* Clean 2-line hierarchy — zero tag overlap */}
        <View style={styles.vBody}>
          <View style={styles.titleRow}>
            <Text style={[styles.vTitle, active && styles.vTitleActive]} numberOfLines={1}>
              {meta.label}
            </Text>
            <View style={styles.seatInline}>
              <User color="#6B7670" size={10} strokeWidth={2.5} />
              <Text style={styles.seatCount}>{meta.seats}</Text>
            </View>
          </View>

          <View style={styles.metaLine}>
            <Text style={styles.vMeta} numberOfLines={1}>
              {meta.etaMin} min{q ? ` · ${formatDropClock(baseTimeMs, q.durationMin)}` : ''}
            </Text>
            {tagLabel ? (
              <View
                style={[
                  styles.microTag,
                  tagTone === 'emerald'
                    ? styles.fastestBadge
                    : tagTone === 'amber'
                      ? styles.popularBadge
                      : styles.spaciousBadge,
                ]}
              >
                {isBestPick ? (
                  <Sparkles color="#047857" size={8.5} strokeWidth={2.6} />
                ) : tagTone === 'emerald' ? (
                  <Zap color="#047857" size={8.5} strokeWidth={2.6} />
                ) : null}
                <Text
                  style={[
                    styles.microTagText,
                    tagTone === 'emerald'
                      ? styles.fastestBadgeText
                      : tagTone === 'amber'
                        ? styles.popularBadgeText
                        : styles.spaciousBadgeText,
                  ]}
                >
                  {tagLabel}
                </Text>
              </View>
            ) : null}
          </View>
        </View>

        {/* Right-aligned compact fare with strikethrough original when discounted */}
        <View style={styles.vPriceWrap}>
          <View style={styles.priceLine}>
            {q && quoteDiscountPaise(q) > 0 && q.fare.totalChargePaise > quotePayablePaise(q) ? (
              <Text style={styles.vPriceOriginal} numberOfLines={1} maxFontSizeMultiplier={1.15}>
                {formatInrPaise(q.fare.totalChargePaise)}
              </Text>
            ) : null}
            <Text
              style={[styles.vPrice, active && styles.vPriceActive]}
              numberOfLines={1}
              maxFontSizeMultiplier={1.15}
            >
              {q ? formatInrPaise(quotePayablePaise(q)) : '-'}
            </Text>
          </View>
          {q && quoteDiscountPaise(q) > 0 ? (
            <View style={styles.cashbackPill}>
              <Text style={styles.cashbackPillText}>
                −{formatInrPaise(quoteDiscountPaise(q))} off
              </Text>
            </View>
          ) : null}
          {q?.platformFeeWaived ? (
            <View style={styles.passPill}>
              <Text style={styles.passPillText}>Pass · ₹0 fee</Text>
            </View>
          ) : null}
        </View>
      </Pressable>
      {!isLast && !active ? <View style={styles.rowDivider} /> : null}
    </Animated.View>
  );
});

export default function RideConfirmScreen() {
  const { t } = useI18n();
  const queryClient = useQueryClient();
  const insets = useSafeAreaInsets();
  const { height: windowHeight } = useWindowDimensions();
  const { user } = useSession();
  const activeCompanyId = (user?.companyId || DEFAULT_COMPANY_ID).trim();

  // Draggable bottom sheet snap heights (map focus, 85% default so all vehicles shine, expanded)
  const minSheetH = Math.round(windowHeight * 0.42);
  const midSheetH = Math.round(windowHeight * 0.85);
  const maxSheetH = Math.round(windowHeight * 0.92);
  const [sheetHeight] = useState(() => new RNAnimated.Value(midSheetH));
  const sheetCurrentRef = useRef(midSheetH);
  const dragStartYRef = useRef(0);
  const dragStartHRef = useRef(midSheetH);
  const lastMoveYRef = useRef(0);
  const lastMoveTimeRef = useRef(0);
  const velocityYRef = useRef(0);

  const snapSheetTo = (target: number) => {
    const clamped = Math.max(minSheetH, Math.min(maxSheetH, target));
    sheetCurrentRef.current = clamped;
    RNAnimated.spring(sheetHeight, {
      toValue: clamped,
      tension: 82,
      friction: 12,
      useNativeDriver: false,
    }).start();
  };

  const handleDragGrant = (e: GestureResponderEvent) => {
    const pageY = e.nativeEvent.pageY;
    dragStartYRef.current = pageY;
    lastMoveYRef.current = pageY;
    lastMoveTimeRef.current = Date.now();
    velocityYRef.current = 0;
    sheetHeight.stopAnimation((val) => {
      sheetCurrentRef.current = val;
      dragStartHRef.current = val;
    });
  };

  const handleDragMove = (e: GestureResponderEvent) => {
    const pageY = e.nativeEvent.pageY;
    const now = Date.now();
    const dt = Math.max(1, now - lastMoveTimeRef.current);
    velocityYRef.current = (pageY - lastMoveYRef.current) / dt;
    lastMoveYRef.current = pageY;
    lastMoveTimeRef.current = now;
    const next = Math.max(
      minSheetH,
      Math.min(maxSheetH, dragStartHRef.current + (dragStartYRef.current - pageY)),
    );
    sheetCurrentRef.current = next;
    sheetHeight.setValue(next);
  };

  const handleDragRelease = () => {
    const vy = velocityYRef.current;
    if (Math.abs(vy) > 0.55) {
      snapSheetTo(vy < 0 ? maxSheetH : minSheetH);
      return;
    }
    const h = sheetCurrentRef.current;
    const snaps = [minSheetH, midSheetH, maxSheetH];
    const nearest = snaps.reduce((prev, curr) =>
      Math.abs(curr - h) < Math.abs(prev - h) ? curr : prev,
    );
    snapSheetTo(nearest);
  };

  const toggleSheetSize = () => {
    const h = sheetCurrentRef.current;
    if (h < (minSheetH + midSheetH) / 2) snapSheetTo(midSheetH);
    else if (h < (midSheetH + maxSheetH) / 2) snapSheetTo(maxSheetH);
    else snapSheetTo(midSheetH);
  };

  const params = useLocalSearchParams<{
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
    vehicleClass?: string;
    vehicleType?: string;
    vehicleClasses?: string;
    stopsJson?: string;
    scheduledAt?: string;
  }>();

  const parsedStops = useMemo(() => {
    if (!params.stopsJson) return [] as { lat: number; lng: number; addressLabel?: string }[];
    try {
      const raw = JSON.parse(params.stopsJson);
      if (!Array.isArray(raw)) return [];
      return raw
        .slice(0, 3)
        .filter((s) => Number.isFinite(Number(s?.lat)) && Number.isFinite(Number(s?.lng)))
        .map((s) => ({
          lat: Number(s.lat),
          lng: Number(s.lng),
          ...(s.addressLabel || s.label ? { addressLabel: String(s.addressLabel || s.label) } : {}),
        }));
    } catch {
      return [];
    }
  }, [params.stopsJson]);

  const initialClass: RideVehicleClass = (() => {
    const candidates = [
      ...(params.vehicleClass ? [params.vehicleClass] : []),
      ...(params.vehicleType ? [params.vehicleType] : []),
      ...(params.vehicleClasses ? params.vehicleClasses.split(',') : []),
    ]
      .map((s) => s.trim().toUpperCase())
      .filter((s): s is RideVehicleClass =>
        (RIDE_VEHICLE_CLASSES as readonly string[]).includes(s),
      );
    return candidates[0] ?? 'BIKE';
  })();

  const mapRef = useRef<MapView | null>(null);
  const [filter, setFilter] = useState<FilterId>('all');
  const [selectedClass, setSelectedClass] = useState<RideVehicleClass>(initialClass);
  const [fleetTick, setFleetTick] = useState(0);
  const [paymentMode, setPaymentMode] = useState<'online' | 'cash'>('online');
  const [notice, setNotice] = useState<{ title: string; message: string } | null>(null);
  const [minSkeletonDone, setMinSkeletonDone] = useState(false);
  const [baseTimeMs] = useState(() => Date.now());

  const pickup = {
    lat: Number(params.pickupLat) || 17.4401,
    lng: Number(params.pickupLng) || 78.3489,
  };
  const drop = {
    lat: Number(params.dropLat) || 17.4565,
    lng: Number(params.dropLng) || 78.3908,
  };

  useEffect(() => {
    const t = setInterval(() => setFleetTick((v) => v + 1), 2800);
    return () => clearInterval(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setMinSkeletonDone(true), 800);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => {
      mapRef.current?.fitToCoordinates(
        [
          { latitude: pickup.lat, longitude: pickup.lng },
          { latitude: drop.lat, longitude: drop.lng },
        ],
        {
          edgePadding: {
            top: Math.max(78, insets.top + 64),
            right: 48,
            bottom: 64,
            left: 48,
          },
          animated: true,
        },
      );
    }, 220);
    return () => clearTimeout(t);
  }, [pickup.lat, pickup.lng, drop.lat, drop.lng, insets.top]);

  // Always scope quote to the authenticated customer's companyId so booking never mismatches.
  const quoteQueries = useQueries({
    queries: RIDE_VEHICLE_CLASSES.map((cls) => ({
      queryKey: ['ride-quote', activeCompanyId, cls, pickup.lat, pickup.lng, drop.lat, drop.lng, params.stopsJson ?? ''],
      queryFn: () =>
        api<QuoteResponse>(
          `/public/rides/quote?companyId=${encodeURIComponent(activeCompanyId)}`,
          {
            method: 'POST',
            body: {
              pickup,
              drop,
              vehicleClass: cls,
              ...(parsedStops.length ? { stops: parsedStops } : {}),
            },
          },
        ),
      staleTime: 30_000,
      retry: 1,
    })),
  });

  const refetchAllQuotes = () => {
    quoteQueries.forEach((q) => void q.refetch());
  };

  const quoteByClass = new Map<RideVehicleClass, QuoteResponse>();
  RIDE_VEHICLE_CLASSES.forEach((cls, idx) => {
    const data = quoteQueries[idx]?.data;
    if (data) quoteByClass.set(cls, data);
  });

  const selectedQuote = quoteByClass.get(selectedClass);
  const firstAvailableQuote = selectedQuote ?? Array.from(quoteByClass.values())[0];
  const selectedDiscountPaise = quoteDiscountPaise(selectedQuote);
  const selectedPassHint = quotePassHint(selectedQuote);
  const quoteCount = quoteByClass.size;
  const recommendation = useMemo(
    () => computeRideRecommendation(quoteByClass, baseTimeMs),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [quoteCount, baseTimeMs, firstAvailableQuote?.quoteToken],
  );
  const firstError = quoteQueries.find((q) => q.error)?.error as Error | undefined;
  const anyLoading = quoteQueries.some((q) => q.isLoading);
  const showSkeleton = !minSkeletonDone || (anyLoading && quoteByClass.size === 0 && !firstError);

  const bookIdempRef = useRef<{ sig: string; key: string } | null>(null);
  const bookMutation = useMutation({
    mutationFn: async () => {
      if (!selectedQuote?.quoteToken) throw new Error('Fare quote is still loading.');
      const sig = `${selectedQuote.quoteToken}|${paymentMode}|${JSON.stringify(parsedStops)}|${params.scheduledAt ?? ''}`;
      if (!bookIdempRef.current || bookIdempRef.current.sig !== sig) {
        bookIdempRef.current = { sig, key: newIdempotencyKey() };
      }
      return api<CreateRideResponse>('/portal/rides', {
        method: 'POST',
        idempotencyKey: bookIdempRef.current.key,
        body: {
          quoteToken: selectedQuote.quoteToken,
          paymentMode,
          ...(parsedStops.length ? { stops: parsedStops } : {}),
          ...(params.scheduledAt ? { scheduledAt: params.scheduledAt } : {}),
        },
      });
    },
    onSuccess: async (res) => {
      bookIdempRef.current = null;
      void playAlert('ride_booked');
      if (res.pickupOtp) await saveRideOtp(res.rideId, 'pickup', res.pickupOtp);
      if (res.dropOtp) await saveRideOtp(res.rideId, 'drop', res.dropOtp);
      void queryClient.invalidateQueries({ queryKey: ['customer-last-route'] });
      void queryClient.invalidateQueries({ queryKey: ['customer-rides-history'] });
      if (res.status === 'searching_driver') {
        router.replace({
          pathname: '/ride/searching',
          params: {
            rideId: res.rideId,
            farePaise: selectedQuote ? String(quotePayablePaise(selectedQuote)) : '',
            vehicleClass: selectedClass,
            pickupLat: String(pickup.lat),
            pickupLng: String(pickup.lng),
          },
        });
      } else {
        router.replace({ pathname: '/ride/active', params: { rideId: res.rideId } });
      }
    },
    onError: (err: Error) => {
      const code = String((err as { code?: string })?.code ?? '');
      const isExpiredQuote =
        code === 'QUOTE_EXPIRED' || /quote.{0,12}(expired|stale|invalid)/i.test(err.message);
      if (isExpiredQuote) {
        bookIdempRef.current = null;
        refetchAllQuotes();
        setNotice({
          title: 'Fare quote expired',
          message: 'We are refreshing prices — please review the updated fare and confirm again.',
        });
        return;
      }
      setNotice(friendlyBookingError(err.message));
    },
  });

  const visibleClasses = RIDE_VEHICLE_CLASSES.filter((cls) => {
    if (filter === 'all') return true;
    return VEHICLE_META[cls].category === filter;
  });

  const fleetSeeds = useMemo(() => buildFleetSeeds(selectedClass), [selectedClass]);

  // Smooth linear corridor patrol around pickup with live directional heading.
  const nearbyVehicles = useMemo(() => {
    return fleetSeeds.map((seed, i) => {
      const arg = fleetTick * seed.speed + seed.phase;
      const travel = Math.sin(arg) * 0.0018;
      const dirSign = Math.cos(arg) >= 0 ? 1 : -1;
      const bearingRad = Math.atan2(seed.dirLng * dirSign, seed.dirLat * dirSign);
      const heading = ((bearingRad * 180) / Math.PI + 360) % 360;
      return {
        id: `${selectedClass}_${i}`,
        latitude: pickup.lat + seed.latOffset + seed.dirLat * travel,
        longitude: pickup.lng + seed.lngOffset + seed.dirLng * travel,
        heading,
        vehicleClass: selectedClass,
      };
    });
  }, [fleetSeeds, pickup.lat, pickup.lng, selectedClass, fleetTick]);

  const openEditRoute = () => {
    router.replace({
      pathname: '/ride/location-picker',
      params: {
        focus: 'drop',
        pickupLat: String(pickup.lat),
        pickupLng: String(pickup.lng),
        pickupLabel: params.pickupLabel || 'Pickup',
        dropLat: String(drop.lat),
        dropLng: String(drop.lng),
        dropLabel: params.dropLabel || 'Drop',
      },
    });
  };

  const selectedMeta = VEHICLE_META[selectedClass];

  return (
    <View style={styles.container}>
      {/* Top Route Map */}
      <View style={styles.mapWrap}>
        <MapView
          ref={mapRef}
          style={StyleSheet.absoluteFill}
          mapType={getMapTileUrlTemplate('osm-carto') ? 'none' : 'standard'}
          showsCompass={false}
          toolbarEnabled={false}
          initialRegion={{
            latitude: (pickup.lat + drop.lat) / 2,
            longitude: (pickup.lng + drop.lng) / 2,
            latitudeDelta: 0.045,
            longitudeDelta: 0.045,
          }}
        >
          {getMapTileUrlTemplate('osm-carto') ? (
            <UrlTile
              urlTemplate={getMapTileUrlTemplate('osm-carto')!}
              maximumZ={19}
              tileSize={256}
              flipY={false}
              shouldReplaceMapContent
            />
          ) : null}
          {/* Subtle route halo + crisp emerald line */}
          <Polyline
            coordinates={[
              { latitude: pickup.lat, longitude: pickup.lng },
              { latitude: drop.lat, longitude: drop.lng },
            ]}
            strokeColor="rgba(0, 93, 66, 0.22)"
            strokeWidth={9}
          />
          <Polyline
            coordinates={[
              { latitude: pickup.lat, longitude: pickup.lng },
              { latitude: drop.lat, longitude: drop.lng },
            ]}
            strokeColor={p.primary}
            strokeWidth={3.5}
          />

          {/* Custom Pickup Marker */}
          <Marker
            coordinate={{ latitude: pickup.lat, longitude: pickup.lng }}
            title="Pickup"
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
            zIndex={20}
          >
            <View collapsable={false} style={styles.pickupPinOuter}>
              <View style={styles.pickupPinInner} />
            </View>
          </Marker>

          {/* Custom Drop Marker */}
          <Marker
            coordinate={{ latitude: drop.lat, longitude: drop.lng }}
            title="Drop"
            anchor={{ x: 0.5, y: 0.5 }}
            tracksViewChanges={false}
            zIndex={20}
          >
            <View collapsable={false} style={styles.dropPinOuter}>
              <View style={styles.dropPinInner} />
            </View>
          </Marker>

          {nearbyVehicles.map((v) => (
            <DriverMarker
              key={v.id}
              latitude={v.latitude}
              longitude={v.longitude}
              heading={v.heading}
              vehicleClass={v.vehicleClass}
              variant="fleet"
              durationMs={2650}
              label={`${selectedMeta.label} nearby`}
            />
          ))}
        </MapView>

        {/* Floating Map Top Bar */}
        <View style={[styles.topOverlay, { top: insets.top + 8 }]} pointerEvents="box-none">
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back"
            onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
            style={({ pressed }) => [styles.circleBtn, pressed && styles.btnPressed]}
          >
            <ArrowLeft color={p.onBackground} size={20} strokeWidth={2.2} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Edit route"
            onPress={openEditRoute}
            style={({ pressed }) => [styles.routePill, pressed && styles.btnPressed]}
          >
            <View style={styles.routeDotPickup} />
            <Text style={styles.routePillText} numberOfLines={1}>
              {params.pickupLabel || 'Pickup'}
            </Text>
            <ArrowRight color={p.outline} size={13} strokeWidth={2.2} />
            <View style={styles.routeDotDrop} />
            <Text style={styles.routePillText} numberOfLines={1}>
              {params.dropLabel || 'Drop'}
            </Text>
            <Pencil color={p.outline} size={12} strokeWidth={2.2} style={styles.editIcon} />
          </Pressable>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Schedule or add stop"
            onPress={() => router.push('/ride/scheduled')}
            style={({ pressed }) => [styles.addStopPill, pressed && styles.btnPressed]}
          >
            <Plus color={p.onBackground} size={15} strokeWidth={2.4} />
            <Text style={styles.addStopText}>Stop</Text>
          </Pressable>
        </View>

        {params.scheduledAt ? (
          <View style={styles.scheduledBanner} testID="confirm-scheduled-banner">
            <Text style={styles.scheduledBannerText}>
              Scheduled · {formatScheduledAt(params.scheduledAt)} IST
            </Text>
            <Text style={styles.scheduledBannerSub}>
              Free cancellation up to 15 minutes before pickup. Standard fee applies thereafter.
            </Text>
          </View>
        ) : null}

        {/* Top-anchored Route Summary Pill — always honest & visible above sheet */}
        <View pointerEvents="none" style={[styles.livePillAnchor, { top: insets.top + 58 }]}>
          <View style={styles.liveFleetBadge}>
            <LivePulseDot />
            <Text style={styles.liveFleetText}>
              {firstAvailableQuote
                ? `${firstAvailableQuote.distanceKm.toFixed(1)} km route`
                : 'Ready to book'}
            </Text>
            <View style={styles.liveDivider} />
            <Text style={styles.liveEtaText}>
              {firstAvailableQuote
                ? `~${Math.max(5, Math.round(firstAvailableQuote.durationMin))} min`
                : 'Finding fare…'}
            </Text>
          </View>
        </View>
      </View>

      {/* Draggable / Adjustable Bottom Sheet: Vehicle Selection */}
      <RNAnimated.View style={[styles.sheet, { height: sheetHeight }]}>
        {/* Floating Pickup / Drop ETA Pill anchored cleanly above sheet handle */}
        <View pointerEvents="none" style={styles.etaFloatPill}>
          <View style={styles.etaFloatDot} />
          <Text style={styles.etaFloatText} numberOfLines={1}>
            Pickup {selectedMeta.etaMin} min
            {selectedQuote ? `  ·  Drop ${formatDropClock(baseTimeMs, selectedQuote.durationMin)}` : ''}
          </Text>
        </View>

        <View
          onStartShouldSetResponder={() => true}
          onMoveShouldSetResponder={() => true}
          onResponderGrant={handleDragGrant}
          onResponderMove={handleDragMove}
          onResponderRelease={handleDragRelease}
          onResponderTerminate={handleDragRelease}
          style={styles.dragZone}
        >
          <Pressable
            accessibilityRole="adjustable"
            accessibilityLabel="Resize ride selection sheet"
            onPress={toggleSheetSize}
            hitSlop={10}
            style={styles.handleTap}
          >
            <View style={styles.handle} />
          </Pressable>

          {/* Sheet Header + Inline Fare Lock */}
          <View style={styles.sheetHeader}>
            <Text style={styles.sheetTitle} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.8}>{t('chooseARide')}</Text>
            <View style={styles.fareLockBadge}>
              <ShieldCheck color={p.primary} size={11.5} strokeWidth={2.5} />
              <Text style={styles.fareLockBadgeText} numberOfLines={1}>{t('fareLocked')}</Text>
            </View>
          </View>
        </View>

        {/* Filter Chips */}
        <View style={styles.filterBar}>
          {FILTERS.map((f) => {
            const active = filter === f.id;
            return (
              <Pressable
                key={f.id}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
                onPress={() => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setFilter(f.id);
                }}
                style={[styles.filterChip, active && styles.filterChipActive]}
              >
                <Text style={[styles.filterText, active && styles.filterTextActive]}>
                  {f.id === 'all'
                    ? t('all')
                    : f.id === 'fastest'
                      ? t('filterFastest')
                      : f.id === 'comfort'
                        ? t('filterComfort')
                        : f.label}
                </Text>
              </Pressable>
            );
          })}
        </View>

        {/* Savings / Pass hint only when applicable */}
        {(selectedQuote && selectedDiscountPaise > 0) || (selectedQuote && selectedPassHint) ? (
          <View style={styles.metaBadgeRow}>
            {selectedQuote && selectedDiscountPaise > 0 ? (
              <View style={styles.discountBadge}>
                <Sparkles color="#047857" size={11.5} strokeWidth={2.4} />
                <Text style={styles.discountBadgeText}>
                  −{formatInrPaise(selectedDiscountPaise)} off
                  {selectedQuote.platformFeeWaived ? ' · Fee ₹0' : ''}
                </Text>
              </View>
            ) : selectedQuote && selectedPassHint ? (
              <View style={styles.passBadge}>
                <Ticket color={p.primary} size={11.5} strokeWidth={2.3} />
                <Text style={styles.passBadgeText}>
                  {selectedPassHint.kind === 'active'
                    ? `Pass active${selectedPassHint.feeWaived ? ' · Fee ₹0' : ''}`
                    : `Pass ${formatInrPaise(selectedPassHint.pricePaise)}/mo · 10% off`}
                </Text>
              </View>
            ) : null}
          </View>
        ) : null}

        <ScrollView
          contentContainerStyle={styles.vehicleList}
          showsVerticalScrollIndicator={false}
        >
          {showSkeleton ? (
            <>
              <VehicleSkeletonCard />
              <VehicleSkeletonCard />
              <VehicleSkeletonCard />
              <VehicleSkeletonCard />
              <VehicleSkeletonCard />
            </>
          ) : (
            visibleClasses.map((cls, idx) => (
              <VehicleRow
                key={cls}
                cls={cls}
                idx={idx}
                active={selectedClass === cls}
                isBestPick={recommendation?.bestClass === cls}
                quote={quoteByClass.get(cls)}
                baseTimeMs={baseTimeMs}
                isLast={idx === visibleClasses.length - 1}
                onSelect={(nextCls) => {
                  void Haptics.selectionAsync().catch(() => undefined);
                  setSelectedClass(nextCls);
                }}
              />
            ))
          )}

          {!showSkeleton && firstError && quoteByClass.size === 0 ? (
            /out.?of.?zone|not serviceable|serviceable|maxroadkm|outside.{0,12}zone|maximum distance/i.test(
              firstError.message,
            ) ? (
              <View style={styles.errorPrompt} accessibilityRole="summary">
                <Text style={{ fontFamily: fonts.extrabold, fontSize: 14, color: p.onSurface, marginBottom: 4 }}>
                  Outside our live city zone
                </Text>
                <Text style={{ fontFamily: fonts.regular, fontSize: 12.5, color: p.onSurfaceVariant, marginBottom: 10 }}>
                  Instant rides are not available for this route yet. You can book a rental or schedule your trip instead.
                </Text>
                <View style={{ flexDirection: 'row', gap: 8 }}>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Try Rental or Outstation"
                    onPress={() => router.push('/ride/rental-request' as never)}
                    style={{
                      flex: 1,
                      minHeight: 48,
                      borderRadius: radii.full,
                      backgroundColor: p.primary,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 12,
                    }}
                  >
                    <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: p.onPrimary }}>
                      Try Rental / Outstation
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Schedule Ride"
                    onPress={() => router.push('/ride/scheduled' as never)}
                    style={{
                      minHeight: 48,
                      borderRadius: radii.full,
                      borderWidth: 1,
                      borderColor: p.outlineVariant,
                      backgroundColor: p.surfaceContainerLowest,
                      alignItems: 'center',
                      justifyContent: 'center',
                      paddingHorizontal: 14,
                    }}
                  >
                    <Text style={{ fontFamily: fonts.bold, fontSize: 13, color: p.onSurface }}>
                      Schedule Ride
                    </Text>
                  </Pressable>
                </View>
              </View>
            ) : (
            <Pressable
              accessibilityRole="button"
              onPress={() => setNotice(friendlyBookingError(firstError.message))}
              style={styles.errorPrompt}
            >
              <Text style={styles.errorPromptText}>
                Fares unavailable for this route — tap for details
              </Text>
            </Pressable>
            )
          ) : null}
        </ScrollView>

        {/* Compact, server-locked fare summary with expandable slab breakdown */}
        {selectedQuote && !showSkeleton ? (
          <FareSummaryCard
            compact
            title="Fare summary"
            subtitle={`${selectedMeta.label} · ${selectedQuote.distanceKm.toFixed(1)} km`}
            totalPaise={quotePayablePaise(selectedQuote)}
            discountPaise={selectedDiscountPaise}
            discountLabel={
              selectedDiscountPaise > 0 ? quoteDiscountLabel(selectedQuote) : undefined
            }
            fareBreakdown={selectedQuote.fareBreakdown}
            fallbackRows={[
              { label: 'Fare subtotal', amountPaise: selectedQuote.fare.fareSubtotalPaise },
              {
                label:
                  selectedQuote.platformFeeWaived === true
                    ? 'Platform fee (Waived · Pass)'
                    : 'Platform fee',
                amountPaise: selectedQuote.fare.platformFeeChargePaise,
              },
              { label: 'GST / Tax', amountPaise: selectedQuote.fare.taxPaise },
            ].filter((row) => row.amountPaise > 0)}
            style={styles.fareSummaryBar}
          />
        ) : null}

        {/* Sticky Compact Bottom Footer */}
        <View style={[styles.footer, { paddingBottom: Math.max(12, insets.bottom + 6) }]}>
          <View style={styles.modeSegmented}>
            {(['online', 'cash'] as const).map((mode) => {
              const allowed = !selectedQuote || selectedQuote.allowedPaymentModes.includes(mode);
              const active = paymentMode === mode;
              return (
                <Pressable
                  key={mode}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: active, disabled: !allowed }}
                  disabled={!allowed}
                  onPress={() => {
                    void Haptics.selectionAsync().catch(() => undefined);
                    setPaymentMode(mode);
                  }}
                  style={[
                    styles.modeSegment,
                    active && styles.modeSegmentActive,
                    !allowed && styles.disabled,
                  ]}
                >
                  {mode === 'online' ? (
                    <QrCode
                      color={active ? p.primary : p.onSurfaceVariant}
                      size={13.5}
                      strokeWidth={2.3}
                    />
                  ) : (
                    <Banknote
                      color={active ? p.primary : p.onSurfaceVariant}
                      size={13.5}
                      strokeWidth={2.3}
                    />
                  )}
                  <Text style={[styles.modeText, active && styles.modeTextActive]}>
                    {mode === 'online' ? 'UPI' : t('cash')}
                  </Text>
                </Pressable>
              );
            })}
          </View>

          <Pressable
            accessibilityRole="button"
            accessibilityLabel={
              showSkeleton
                ? t('findingBestFares')
                : bookMutation.isPending
                  ? t('confirmingRide')
                  : selectedQuote
                    ? `Book ${selectedMeta.label} for ${formatInrPaise(quotePayablePaise(selectedQuote))}`
                    : `Book ${selectedMeta.label}`
            }
            disabled={showSkeleton || !selectedQuote || bookMutation.isPending}
            onPress={() => bookMutation.mutate()}
            style={({ pressed }) => [
              styles.cta,
              (showSkeleton || !selectedQuote || bookMutation.isPending) && styles.disabled,
              pressed && styles.btnPressed,
            ]}
          >
            <Text style={styles.ctaText} numberOfLines={1} maxFontSizeMultiplier={1.15}>
              {showSkeleton
                ? t('findingBestFares')
                : bookMutation.isPending
                  ? t('confirmingRide')
                  : `${selectedMeta.label}`}
            </Text>
            {!showSkeleton && !bookMutation.isPending && selectedQuote ? (
              <View style={styles.ctaPricePill}>
                <Text style={styles.ctaPriceText}>
                  {formatInrPaise(quotePayablePaise(selectedQuote))}
                </Text>
              </View>
            ) : null}
          </Pressable>
        </View>
      </RNAnimated.View>

      {/* Clean Interactive Error / Notice Modal */}
      <NoticeModal
        visible={Boolean(notice)}
        tone="warning"
        title={notice?.title || 'Notice'}
        message={notice?.message || ''}
        primaryLabel="Refresh Fare"
        onPrimary={refetchAllQuotes}
        secondaryLabel="Edit Route"
        onSecondary={openEditRoute}
        onClose={() => setNotice(null)}
      />
    </View>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.surfaceContainerLowest },

  // Map Area (fills behind draggable sheet)
  mapWrap: {
    flex: 1,
    width: '100%',
    position: 'relative',
    backgroundColor: p.surfaceContainerLow,
  },
  pickupPinOuter: {
    width: 22,
    height: 22,
    borderRadius: 11,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: p.primary,
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  pickupPinInner: {
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: p.primary,
  },
  dropPinOuter: {
    width: 22,
    height: 22,
    borderRadius: 7,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 2,
    borderColor: '#181D1A',
    shadowColor: '#000',
    shadowOpacity: 0.18,
    shadowRadius: 4,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  dropPinInner: {
    width: 8,
    height: 8,
    borderRadius: 2,
    backgroundColor: '#DC2626',
  },

  // Floating Top Bar
  topOverlay: {
    position: 'absolute',
    left: spacing.pageMargin,
    right: spacing.pageMargin,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  circleBtn: {
    width: 42,
    height: 42,
    borderRadius: 21,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: 'rgba(24, 29, 26, 0.06)',
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 4,
  },
  routePill: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    height: 42,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 12,
    gap: 6,
    borderWidth: 1,
    borderColor: 'rgba(24, 29, 26, 0.06)',
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 4,
  },
  routeDotPickup: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: p.primary,
  },
  routeDotDrop: {
    width: 7,
    height: 7,
    borderRadius: 2,
    backgroundColor: '#DC2626',
  },
  routePillText: {
    flexShrink: 1,
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: p.onBackground,
  },
  editIcon: { marginLeft: 'auto' },
  addStopPill: {
    flexDirection: 'row',
    alignItems: 'center',
    height: 42,
    paddingHorizontal: 12,
    borderRadius: radii.full,
    backgroundColor: '#FFFFFF',
    gap: 4,
    borderWidth: 1,
    borderColor: 'rgba(24, 29, 26, 0.06)',
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.1,
    shadowRadius: 10,
    elevation: 4,
  },
  addStopText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onBackground,
  },
  scheduledBanner: {
    marginHorizontal: spacing.pageMargin,
    marginTop: 8,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
    gap: 2,
  },
  scheduledBannerText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: '#065F46',
  },
  scheduledBannerSub: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#047857',
  },

  // Live Fleet Availability Pill (positioned below top bar)
  livePillAnchor: {
    position: 'absolute',
    left: 0,
    right: 0,
    alignItems: 'center',
  },
  liveFleetBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: 'rgba(14, 26, 20, 0.92)',
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 7,
    shadowColor: '#000',
    shadowOffset: { width: 0, height: 4 },
    shadowOpacity: 0.18,
    shadowRadius: 8,
    elevation: 5,
  },
  liveDotWrap: {
    width: 10,
    height: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveDotPulse: {
    position: 'absolute',
    width: 8,
    height: 8,
    borderRadius: 4,
    backgroundColor: '#34D399',
  },
  liveDotCore: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#34D399',
  },
  liveFleetText: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
    fontSize: 11.5,
    letterSpacing: 0.1,
  },
  liveDivider: {
    width: 1,
    height: 11,
    backgroundColor: 'rgba(255,255,255,0.24)',
  },
  liveEtaText: {
    fontFamily: fonts.medium,
    color: '#A7F3D0',
    fontSize: 11.5,
  },

  // Draggable Bottom Sheet
  sheet: {
    position: 'absolute',
    left: 0,
    right: 0,
    bottom: 0,
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: -5 },
    shadowOpacity: 0.11,
    shadowRadius: 18,
    elevation: 12,
  },
  etaFloatPill: {
    position: 'absolute',
    top: -40,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#FFFFFF',
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: 'rgba(14, 26, 20, 0.08)',
    paddingHorizontal: 12,
    paddingVertical: 6,
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: 3 },
    shadowOpacity: 0.12,
    shadowRadius: 8,
    elevation: 5,
  },
  etaFloatDot: {
    width: 7,
    height: 7,
    borderRadius: 3.5,
    backgroundColor: '#10B981',
  },
  etaFloatText: {
    fontFamily: fonts.bold,
    fontSize: 11.5,
    color: '#0F172A',
    fontVariant: ['tabular-nums'],
  },
  fareSummaryBar: {
    marginHorizontal: spacing.pageMargin,
    marginBottom: 6,
  },
  dragZone: {
    paddingTop: 8,
  },
  handleTap: {
    alignItems: 'center',
    paddingVertical: 4,
    marginBottom: 4,
  },
  handle: {
    width: 44,
    height: 4.5,
    borderRadius: 3,
    backgroundColor: '#CBD4CE',
  },
  sheetHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.pageMargin,
    marginBottom: 10,
  },
  sheetTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: '#111915',
    letterSpacing: -0.2,
  },
  tripChip: {
    backgroundColor: '#F1F5F2',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  tripChipText: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#3E4943',
    fontVariant: ['tabular-nums'],
  },
  filterBar: {
    flexDirection: 'row',
    paddingHorizontal: spacing.pageMargin,
    gap: 6,
    marginBottom: 8,
  },
  filterChip: {
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#F3F6F4',
    justifyContent: 'center',
    alignItems: 'center',
  },
  filterChipActive: {
    backgroundColor: '#111915',
  },
  filterText: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#4D5952',
  },
  filterTextActive: {
    fontFamily: fonts.bold,
    color: '#FFFFFF',
  },
  parcelShortcut: {
    marginLeft: 'auto',
    height: 28,
    paddingHorizontal: 10,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
  },
  parcelShortcutText: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#047857',
  },

  // Smart Recommendation & Quick Comparison Strip
  insightBox: {
    marginHorizontal: spacing.pageMargin,
    marginBottom: 8,
    borderRadius: 14,
    backgroundColor: '#F5F9F6',
    borderWidth: 1,
    borderColor: '#E3ECE6',
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 7,
  },
  insightTop: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  insightIcon: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: '#DDF3E8',
    alignItems: 'center',
    justifyContent: 'center',
  },
  insightCopy: {
    flex: 1,
    minWidth: 0,
  },
  insightTitle: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: '#2B3730',
  },
  insightStrong: {
    fontFamily: fonts.extrabold,
    color: '#073B2B',
  },
  insightSub: {
    fontFamily: fonts.medium,
    fontSize: 10.5,
    color: '#5C6962',
    marginTop: 1,
  },
  trafficTag: {
    paddingHorizontal: 7,
    paddingVertical: 2.5,
    borderRadius: 6,
  },
  trafficHeavy: { backgroundColor: '#FEE2E2' },
  trafficMod: { backgroundColor: '#FEF3C7' },
  trafficClear: { backgroundColor: '#D1FAE5' },
  trafficTagText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    textTransform: 'uppercase',
    letterSpacing: 0.2,
  },
  trafficHeavyText: { color: '#B91C1C' },
  trafficModText: { color: '#B45309' },
  trafficClearText: { color: '#047857' },
  compareStrip: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  compareChip: {
    flex: 1,
    paddingVertical: 4,
    paddingHorizontal: 6,
    borderRadius: 8,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5ECE7',
    alignItems: 'center',
  },
  compareChipGap: { marginLeft: 5 },
  metaBadgeRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 6,
    flexGrow: 0,
  },
  fareLockBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
  },
  fareLockBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: p.primary,
    fontVariant: ['tabular-nums'],
  },
  discountBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: '#D1FAE5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
  },
  discountBadgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  passBadge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 4,
    borderRadius: radii.full,
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
  },
  passBadgeText: {
    fontFamily: fonts.bold,
    fontSize: 10.5,
    color: '#92400E',
    fontVariant: ['tabular-nums'],
  },
  compareChipActive: {
    backgroundColor: '#E6F5EE',
    borderColor: 'rgba(0, 93, 66, 0.3)',
  },
  compareLabel: {
    fontFamily: fonts.semibold,
    fontSize: 9.5,
    color: '#4F5D55',
  },
  compareLabelActive: {
    fontFamily: fonts.bold,
    color: '#073B2B',
  },

  // Vehicle List — Compact Clean Rows (-20%)
  vehicleList: {
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  skeletonCard: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 58,
    borderRadius: 13,
    backgroundColor: '#FFFFFF',
    paddingHorizontal: 10,
    paddingVertical: 7,
    gap: 10,
  },
  skeletonBody: { flex: 1, gap: 5 },
  skeletonRight: { alignItems: 'flex-end', gap: 4 },

  vehicleRow: {
    position: 'relative',
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 64,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: 'transparent',
    backgroundColor: 'transparent',
    paddingVertical: 8,
    paddingHorizontal: 11,
    gap: 11,
  },
  vehicleRowActive: {
    borderColor: 'rgba(0, 93, 66, 0.34)',
    backgroundColor: '#F0FAF5',
    shadowColor: '#043B2B',
    shadowOffset: { width: 0, height: 6 },
    shadowOpacity: 0.1,
    shadowRadius: 12,
    elevation: 4,
  },
  activeAccentBar: {
    position: 'absolute',
    left: 0,
    top: 14,
    bottom: 14,
    width: 3.5,
    borderTopRightRadius: 4,
    borderBottomRightRadius: 4,
    backgroundColor: p.primary,
  },
  rowDivider: {
    height: 1,
    backgroundColor: '#EEF2EF',
    marginLeft: 80,
    marginRight: 11,
  },
  cardPressed: { opacity: 0.88, transform: [{ scale: 0.985 }] },
  btnPressed: { opacity: 0.92, transform: [{ translateY: 1.5 }, { scale: 0.985 }] },

  imgStage: {
    width: 60,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  floorShadow: {
    position: 'absolute',
    bottom: 2,
    width: 40,
    height: 7,
    borderRadius: 999,
    backgroundColor: 'rgba(14, 26, 20, 0.09)',
  },
  floorShadowActive: {
    width: 46,
    height: 8,
    backgroundColor: 'rgba(0, 93, 66, 0.2)',
  },
  vehicleImg: {
    width: 54,
    height: 39,
  },
  vehicleImgActive: {
    transform: [{ translateY: -2 }, { scale: 1.1 }],
  },

  vBody: {
    flex: 1,
    minWidth: 0,
    overflow: 'hidden',
    gap: 2,
    justifyContent: 'center',
  },
  titleRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  vTitle: {
    flexShrink: 1,
    fontFamily: fonts.bold,
    fontSize: 14,
    color: '#111915',
    letterSpacing: -0.2,
  },
  vTitleActive: {
    fontFamily: fonts.extrabold,
    color: '#073B2B',
  },
  seatInline: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2,
  },
  seatCount: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: '#637069',
  },
  metaLine: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
  },
  microTag: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 2.5,
    paddingHorizontal: 5,
    paddingVertical: 1.5,
    borderRadius: 4,
    flexShrink: 0,
  },
  fastestBadge: { backgroundColor: '#D1FAE5' },
  popularBadge: { backgroundColor: '#FEF3C7' },
  spaciousBadge: { backgroundColor: '#E0E7FF' },
  microTagText: {
    fontFamily: fonts.bold,
    fontSize: 8,
    letterSpacing: 0.2,
    textTransform: 'uppercase',
  },
  fastestBadgeText: { color: '#047857' },
  popularBadgeText: { color: '#B45309' },
  spaciousBadgeText: { color: '#3730A3' },

  vMeta: {
    flexShrink: 1,
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#5B6760',
  },

  vPriceWrap: {
    alignItems: 'flex-end',
    justifyContent: 'center',
    gap: 2,
    minWidth: 58,
    flexShrink: 0,
  },
  priceLine: {
    flexDirection: 'row',
    alignItems: 'baseline',
    gap: 5,
  },
  vPriceOriginal: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: '#8B9690',
    textDecorationLine: 'line-through',
    fontVariant: ['tabular-nums'],
  },
  vPrice: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#111915',
    letterSpacing: -0.2,
    fontVariant: ['tabular-nums'],
  },
  vPriceActive: {
    color: p.primary,
  },
  vSubDesc: {
    fontFamily: fonts.medium,
    fontSize: 9.5,
    color: '#737F78',
  },
  passPill: {
    backgroundColor: '#D1FAE5',
    paddingHorizontal: 5,
    paddingVertical: 1,
    borderRadius: 4,
  },
  passPillText: {
    fontFamily: fonts.bold,
    fontSize: 8.5,
    color: '#047857',
  },

  errorPrompt: {
    minHeight: 50,
    borderRadius: 14,
    backgroundColor: '#FEF3C7',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 14,
    marginTop: 4,
  },
  errorPromptText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: '#92400E',
    textAlign: 'center',
  },

  // Footer
  footer: {
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    gap: 10,
    borderTopWidth: 1,
    borderTopColor: '#EDF2EE',
    backgroundColor: '#FFFFFF',
  },
  modeSegmented: {
    flexDirection: 'row',
    backgroundColor: '#EAF0EC',
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#DCE5DE',
    padding: 3,
    gap: 4,
  },
  modeSegment: {
    flex: 1,
    height: 38,
    borderRadius: radii.full,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  modeSegmentActive: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: 'rgba(0, 93, 66, 0.14)',
    shadowColor: '#0E1A14',
    shadowOffset: { width: 0, height: 2 },
    shadowOpacity: 0.1,
    shadowRadius: 5,
    elevation: 3,
  },
  modeText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    color: p.onSurfaceVariant,
  },
  modeTextActive: {
    fontFamily: fonts.bold,
    color: '#0E1A14',
  },
  combinedEntry: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#BAE6FD',
    backgroundColor: '#EFF6FF',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  combinedEntryText: { fontFamily: fonts.bold, fontSize: 12.5, color: '#075985' },
  splitEntry: {
    minHeight: 44,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 12,
  },
  splitEntryText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  cta: {
    height: 54,
    borderRadius: 16,
    backgroundColor: p.primary,
    borderTopWidth: 1,
    borderTopColor: 'rgba(255,255,255,0.22)',
    borderBottomWidth: 3,
    borderBottomColor: '#043B2B',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 18,
    gap: 10,
    shadowColor: p.primary,
    shadowOffset: { width: 0, height: 8 },
    shadowOpacity: 0.28,
    shadowRadius: 14,
    elevation: 6,
  },
  ctaText: {
    fontFamily: fonts.bold,
    fontSize: 15.5,
    color: '#FFFFFF',
    letterSpacing: 0.15,
  },
  ctaPricePill: {
    backgroundColor: 'rgba(255,255,255,0.2)',
    borderWidth: 1,
    borderColor: 'rgba(255,255,255,0.25)',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
  },
  ctaPriceText: {
    fontFamily: fonts.extrabold,
    fontSize: 13.5,
    color: '#FFFFFF',
    fontVariant: ['tabular-nums'],
  },
  cashbackPill: {
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  cashbackPillText: {
    fontFamily: fonts.bold,
    fontSize: 9.5,
    color: '#047857',
    fontVariant: ['tabular-nums'],
  },
  cashbackStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#F0FDF4',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  cashbackStripIcon: {
    width: 28,
    height: 28,
    borderRadius: 9,
    backgroundColor: '#D1FAE5',
    alignItems: 'center',
    justifyContent: 'center',
  },
  cashbackStripTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 12.5,
    color: '#065F46',
    fontVariant: ['tabular-nums'],
  },
  cashbackStripSub: {
    fontFamily: fonts.medium,
    fontSize: 11,
    color: '#047857',
    marginTop: 1,
  },
  passValueStrip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  passValueText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: '#065F46',
    lineHeight: 15,
  },
  fareBreakdownLine: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: p.onSurfaceVariant,
    textAlign: 'center',
  },
  disabled: { opacity: 0.45 },
});
