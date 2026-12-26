import { useMutation, useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Check, MapPin, ShieldCheck } from 'lucide-react-native';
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
import { api, DEFAULT_COMPANY_ID, newIdempotencyKey } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { Interactive3DIcon } from '../../components/ui/Interactive3DIcon';
import { ASSETS_3D, type Vehicle3DKey } from '../../constants/assets3d';
import { saveRentalRequestDraft, type HandoverMode } from '../../lib/rental';
import { colors, radii } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

type RentalPackageCode = '1H_10KM' | '2H_20KM' | '4H_40KM' | '6H_60KM';

const RENTAL_PACKAGES: {
  code: RentalPackageCode;
  hours: string;
  km: string;
  useCase: string;
  tag?: string;
}[] = [
  { code: '1H_10KM', hours: '1 hr', km: '10 km', useCase: 'Quick errand' },
  { code: '2H_20KM', hours: '2 hr', km: '20 km', useCase: 'Shopping trip', tag: 'POPULAR' },
  { code: '4H_40KM', hours: '4 hr', km: '40 km', useCase: 'Work meetings', tag: '10% OFF' },
  { code: '6H_60KM', hours: '6 hr', km: '60 km', useCase: 'Half-day city', tag: '15% OFF' },
];

const RENTAL_VEHICLES: { code: Vehicle3DKey; label: string; seats: string }[] = [
  { code: 'AUTO', label: 'Auto', seats: '3 seats' },
  { code: 'E_AUTO', label: 'E-Auto', seats: '3 seats' },
  { code: 'CAB_ECONOMY', label: 'Economy', seats: '4 seats' },
  { code: 'CAB_MINI', label: 'Mini', seats: '4 seats' },
  { code: 'CAB_PRIME', label: 'Prime', seats: '4 seats' },
  { code: 'CAB_SUV', label: 'SUV', seats: '6 seats' },
];

type RentalQuoteResponse = {
  quoteId: string;
  quoteToken: string;
  vehicleClass: string;
  rideType?: string;
  rentalPackageCode?: RentalPackageCode;
  rentalSnapshot?: {
    packageCode: RentalPackageCode;
    label: string;
    includedHours: number;
    includedMinutes: number;
    includedKm: number;
    basePackagePaise: number;
    extraKmPaise: number;
    extraMinPaise: number;
  };
  fare: {
    baseFarePaise: number;
    fareSubtotalPaise: number;
    platformFeeChargePaise: number;
    taxPaise: number;
    totalChargePaise: number;
  };
};

export default function CustomerHourlyRentalsScreen() {
  const { t } = useI18n();
  const { user } = useSession();
  const activeCompanyId = user?.companyId || DEFAULT_COMPANY_ID;
  const params = useLocalSearchParams<{
    pickupLabel?: string;
    pickupLat?: string;
    pickupLng?: string;
    dropLabel?: string;
    dropLat?: string;
    dropLng?: string;
    vehicleClass?: string;
    rentalPackageCode?: string;
    handoverMode?: string;
  }>();

  const initialPkg = RENTAL_PACKAGES.some((pkg) => pkg.code === params.rentalPackageCode)
    ? (params.rentalPackageCode as RentalPackageCode)
    : '2H_20KM';
  const initialClass = RENTAL_VEHICLES.some((v) => v.code === params.vehicleClass)
    ? (params.vehicleClass as Vehicle3DKey)
    : 'CAB_ECONOMY';
  const initialHandover: HandoverMode =
    params.handoverMode === 'customer_pickup' ? 'customer_pickup' : 'owner_delivers';

  const [packageCode, setPackageCode] = useState<RentalPackageCode>(initialPkg);
  const [vehicleClass, setVehicleClass] = useState<Vehicle3DKey>(initialClass);
  const [handoverMode, setHandoverMode] = useState<HandoverMode>(initialHandover);
  const [bookingError, setBookingError] = useState<string | null>(null);
  const [dropClearedForSig, setDropClearedForSig] = useState<string | null>(null);

  const selectedPkg = RENTAL_PACKAGES.find((pkg) => pkg.code === packageCode) ?? RENTAL_PACKAGES[1];
  const selectedVehicle = RENTAL_VEHICLES.find((v) => v.code === vehicleClass) ?? RENTAL_VEHICLES[2];

  const dropSig = `${params.dropLat || ''}|${params.dropLng || ''}`;
  const pickup = useMemo(() => {
    const lat = Number(params.pickupLat);
    const lng = Number(params.pickupLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !params.pickupLat) return null;
    return {
      lat,
      lng,
      addressLabel: params.pickupLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }, [params.pickupLat, params.pickupLng, params.pickupLabel]);

  const drop = useMemo(() => {
    if (dropClearedForSig === dropSig) return null;
    const lat = Number(params.dropLat);
    const lng = Number(params.dropLng);
    if (!Number.isFinite(lat) || !Number.isFinite(lng) || !params.dropLat) return null;
    return {
      lat,
      lng,
      addressLabel: params.dropLabel || `${lat.toFixed(4)}, ${lng.toFixed(4)}`,
    };
  }, [dropClearedForSig, dropSig, params.dropLat, params.dropLng, params.dropLabel]);

  const quoteQuery = useQuery({
    queryKey: ['rental-quote', activeCompanyId, pickup?.lat, pickup?.lng, drop?.lat, drop?.lng, packageCode, vehicleClass],
    enabled: Boolean(pickup),
    retry: 1,
    staleTime: 20_000,
    queryFn: () =>
      api<RentalQuoteResponse>(
        `/public/rides/quote?companyId=${encodeURIComponent(activeCompanyId)}`,
        {
          method: 'POST',
          body: {
            pickup,
            drop: drop ?? pickup,
            vehicleClass,
            rideType: 'rental',
            rentalPackageCode: packageCode,
          },
        },
      ),
  });

  const bookMutation = useMutation({
    mutationFn: async () => {
      const q = quoteQuery.data;
      if (!q?.quoteToken) throw new Error('Get a rental quote first.');
      return api<{ rideId?: string }>('/portal/rides', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          quoteToken: q.quoteToken,
          paymentMode: 'online',
        },
      });
    },
    onSuccess: (res) => {
      setBookingError(null);
      if (res?.rideId) {
        const pkgLabel = `${selectedPkg.hours} / ${selectedPkg.km}`;
        const totalPaise = quoteQuery.data?.fare?.totalChargePaise;
        saveRentalRequestDraft(res.rideId, {
          rideId: res.rideId,
          pickupLat: pickup ? String(pickup.lat) : '',
          pickupLng: pickup ? String(pickup.lng) : '',
          pickupLabel: pickup?.addressLabel || '',
          ...(drop
            ? {
                dropLat: String(drop.lat),
                dropLng: String(drop.lng),
                dropLabel: drop.addressLabel,
              }
            : {}),
          vehicleClass,
          rentalPackageCode: packageCode,
          handoverMode,
          pkgLabel,
          ...(typeof totalPaise === 'number' ? { totalPaise } : {}),
          createdAtMs: Date.now(),
        });
        router.replace({
          pathname: '/ride/rental-request',
          params: {
            rideId: res.rideId,
            handoverMode,
            vehicleClass,
            rentalPackageCode: packageCode,
            pkgLabel,
            ...(pickup
              ? {
                  pickupLat: String(pickup.lat),
                  pickupLng: String(pickup.lng),
                  pickupLabel: pickup.addressLabel,
                }
              : {}),
            ...(drop
              ? {
                  dropLat: String(drop.lat),
                  dropLng: String(drop.lng),
                  dropLabel: drop.addressLabel,
                }
              : {}),
            ...(typeof totalPaise === 'number' ? { totalPaise: String(totalPaise) } : {}),
          },
        });
      }
    },
    onError: (err: Error) => {
      setBookingError(err.message || 'Could not book hourly rental.');
    },
  });

  const openLocationPicker = (focus: 'pickup' | 'drop') => {
    router.push({
      pathname: '/ride/location-picker',
      params: {
        focus,
        returnTo: '/ride/rentals',
        vehicleClass,
        rentalPackageCode: packageCode,
        ...(pickup
          ? {
              pickupLat: String(pickup.lat),
              pickupLng: String(pickup.lng),
              pickupLabel: pickup.addressLabel,
            }
          : {}),
        ...(drop
          ? {
              dropLat: String(drop.lat),
              dropLng: String(drop.lng),
              dropLabel: drop.addressLabel,
            }
          : {}),
      },
    });
  };

  const quote = quoteQuery.data;
  const snap = quote?.rentalSnapshot;

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('hourlyRentals')} subtitle="Keep one pilot · Unlimited stops" />

      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {/* Compact 3D Hero Strip */}
        <View style={styles.heroCard}>
          <Interactive3DIcon
            source={ASSETS_3D.services.schedule}
            size={46}
            showGlow
            glowColor="#0F766E"
            accessibilityLabel="Hourly rental 3D icon"
          />
          <View style={styles.heroCopy}>
            <View style={styles.heroTitleRow}>
              <Text style={styles.heroTitle}>Dedicated Pilot By The Hour</Text>
              <View style={styles.heroBadge}>
                <Text style={styles.heroBadgeText}>{selectedPkg.hours}</Text>
              </View>
            </View>
            <View style={styles.pillRow}>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>Unlimited stops</Text>
              </View>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>No re-booking</Text>
              </View>
              <View style={styles.miniPill}>
                <Text style={styles.miniPillText}>Live timer</Text>
              </View>
            </View>
          </View>
        </View>

        {/* 1. Compact Pickup & Optional Drop Card */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <View style={styles.titleWithIcon}>
              <Interactive3DIcon
                source={ASSETS_3D.services.pinMap}
                size={20}
                accessibilityLabel="Pickup pin icon"
              />
              <Text style={styles.sectionTitle}>Pickup & Drop</Text>
            </View>
            <Pressable accessibilityRole="button" onPress={() => openLocationPicker('pickup')}>
              <Text style={styles.changeText}>{pickup ? 'Edit Pickup' : 'Select'}</Text>
            </Pressable>
          </View>

          <Pressable
            accessibilityRole="button"
            onPress={() => openLocationPicker('pickup')}
            style={[styles.pickupRow, !pickup && styles.pickupRowEmpty]}
          >
            {pickup ? (
              <View style={styles.pickupDot} />
            ) : (
              <Interactive3DIcon
                source={ASSETS_3D.mascot.location}
                size={32}
                accessibilityLabel="Location mascot"
              />
            )}
            <Text style={[styles.pickupText, !pickup && styles.pickupPlaceholder]} numberOfLines={1}>
              {pickup ? pickup.addressLabel : 'Tap to choose starting pickup on map'}
            </Text>
            <MapPin color="#0F766E" size={16} strokeWidth={2.2} />
          </Pressable>

          {pickup ? (
            <View style={styles.dropRowWrap}>
              <Pressable
                accessibilityRole="button"
                onPress={() => openLocationPicker('drop')}
                style={[styles.pickupRow, styles.dropRow]}
              >
                <View style={styles.dropDot} />
                <Text style={[styles.pickupText, !drop && styles.pickupPlaceholder]} numberOfLines={1}>
                  {drop ? drop.addressLabel : 'Drop location (optional — default: same as pickup)'}
                </Text>
                <MapPin color="#0F172A" size={15} strokeWidth={2.2} />
              </Pressable>
              {drop ? (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => setDropClearedForSig(dropSig)}
                  style={styles.clearDropBtn}
                >
                  <Text style={styles.clearDropText}>Reset</Text>
                </Pressable>
              ) : null}
            </View>
          ) : null}
        </View>

        {/* 2. Tight 2x2 Package Grid */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.sectionTitle}>Choose Package</Text>
            <Text style={styles.metaHint}>{selectedPkg.km} included</Text>
          </View>
          <View style={styles.grid}>
            {RENTAL_PACKAGES.map((pkg) => {
              const active = pkg.code === packageCode;
              return (
                <Pressable
                  key={pkg.code}
                  accessibilityRole="button"
                  onPress={() => setPackageCode(pkg.code)}
                  style={[styles.pkgCard, active && styles.pkgCardActive]}
                >
                  <View style={styles.pkgTopRow}>
                    <Text style={[styles.pkgHours, active && styles.pkgTextActive]}>{pkg.hours}</Text>
                    {pkg.tag ? (
                      <View style={[styles.pkgTag, active && styles.pkgTagActive]}>
                        <Text style={[styles.pkgTagText, active && styles.pkgTagTextActive]}>
                          {pkg.tag}
                        </Text>
                      </View>
                    ) : null}
                  </View>
                  <Text style={[styles.pkgKm, active && styles.pkgSubActive]}>
                    {pkg.km} · {pkg.useCase}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 3. Horizontal 3D Vehicle Selector */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.sectionTitle}>Choose Vehicle</Text>
            <Text style={styles.metaHint}>{selectedVehicle.label} · {selectedVehicle.seats}</Text>
          </View>
          <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.vehicleRow}>
            {RENTAL_VEHICLES.map((v) => {
              const active = v.code === vehicleClass;
              return (
                <Pressable
                  key={v.code}
                  accessibilityRole="button"
                  onPress={() => setVehicleClass(v.code)}
                  style={[styles.vehicleCard, active && styles.vehicleCardActive]}
                >
                  {active ? (
                    <View style={styles.activeCheck}>
                      <Check color="#FFFFFF" size={10} strokeWidth={3} />
                    </View>
                  ) : null}
                  <Interactive3DIcon
                    source={ASSETS_3D.vehicles[v.code]}
                    size={42}
                    accessibilityLabel={`${v.label} 3D icon`}
                  />
                  <Text style={[styles.vehicleName, active && styles.vehicleNameActive]} numberOfLines={1}>
                    {v.label}
                  </Text>
                  <Text style={[styles.vehicleSeats, active && styles.vehicleSeatsActive]}>{v.seats}</Text>
                </Pressable>
              );
            })}
          </ScrollView>
        </View>

        {/* 3b. Handover Preference */}
        <View style={styles.card}>
          <View style={styles.cardHeaderRow}>
            <Text style={styles.sectionTitle}>Handover Mode</Text>
            <Text style={styles.metaHint}>Confirmed on accept</Text>
          </View>
          <View style={styles.handoverRow}>
            {(
              [
                { mode: 'owner_delivers' as HandoverMode, title: 'Owner Delivers', sub: 'Pilot brings vehicle' },
                { mode: 'customer_pickup' as HandoverMode, title: 'Customer Pickup', sub: 'Collect at pilot hub' },
              ]
            ).map((opt) => {
              const active = handoverMode === opt.mode;
              return (
                <Pressable
                  key={opt.mode}
                  accessibilityRole="button"
                  onPress={() => setHandoverMode(opt.mode)}
                  style={[styles.handoverBtn, active && styles.handoverBtnActive]}
                >
                  <Text style={[styles.handoverTitle, active && styles.handoverTitleActive]}>
                    {opt.title}
                  </Text>
                  <Text style={[styles.handoverSub, active && styles.handoverSubActive]}>
                    {opt.sub}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>

        {/* 4. Live Package Fare Estimate */}
        <View style={styles.estimateCard}>
          <View style={styles.estimateHeader}>
            <View style={styles.titleWithIcon}>
              <Interactive3DIcon
                source={ASSETS_3D.vehicles[vehicleClass]}
                size={32}
                accessibilityLabel="Selected rental vehicle"
              />
              <View>
                <Text style={styles.sectionTitle}>Live Package Estimate</Text>
                <Text style={styles.estimateSub}>
                  {selectedPkg.hours} / {selectedPkg.km} · {selectedVehicle.label}
                </Text>
              </View>
            </View>
            {quoteQuery.isFetching ? (
              <ActivityIndicator color={p.primary} size="small" />
            ) : quote ? (
              <Text style={styles.heroPrice}>{formatInrPaise(quote.fare.totalChargePaise)}</Text>
            ) : null}
          </View>

          <View style={styles.kpiRow}>
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>TIME</Text>
              <Text style={styles.kpiVal}>{selectedPkg.hours}</Text>
            </View>
            <View style={styles.kpiDivider} />
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>INCLUDED</Text>
              <Text style={styles.kpiVal}>{selectedPkg.km}</Text>
            </View>
            <View style={styles.kpiDivider} />
            <View style={styles.kpiBox}>
              <Text style={styles.kpiLabel}>STOPS</Text>
              <Text style={styles.kpiVal}>Unlimited</Text>
            </View>
          </View>

          {!pickup ? (
            <Text style={styles.fareHint}>Pick a starting location above to load live package fare.</Text>
          ) : quoteQuery.isError ? (
            <Text style={styles.errorText}>
              {(quoteQuery.error as Error)?.message || 'Rental quote unavailable for this vehicle or zone.'}
            </Text>
          ) : quote ? (
            <View style={styles.fareBody}>
              <View style={styles.fareRow}>
                <Text style={styles.fareLabel}>Package ({snap?.label || packageCode})</Text>
                <Text style={styles.fareVal}>{formatInrPaise(quote.fare.baseFarePaise)}</Text>
              </View>
              <View style={styles.fareRow}>
                <Text style={styles.fareLabel}>Platform fee</Text>
                <Text style={styles.fareVal}>{formatInrPaise(quote.fare.platformFeeChargePaise)}</Text>
              </View>
              {quote.fare.taxPaise > 0 ? (
                <View style={styles.fareRow}>
                  <Text style={styles.fareLabel}>Taxes</Text>
                  <Text style={styles.fareVal}>{formatInrPaise(quote.fare.taxPaise)}</Text>
                </View>
              ) : null}
              <View style={styles.divider} />
              <View style={styles.fareRow}>
                <Text style={styles.totalLabel}>Total Estimate</Text>
                <Text style={styles.totalVal}>{formatInrPaise(quote.fare.totalChargePaise)}</Text>
              </View>
              {snap ? (
                <View style={styles.overageBox}>
                  <ShieldCheck color="#0F766E" size={13} strokeWidth={2.3} />
                  <Text style={styles.overageText}>
                    Overage: {formatInrPaise(snap.extraKmPaise)}/km · {formatInrPaise(snap.extraMinPaise)}/min
                  </Text>
                </View>
              ) : null}
            </View>
          ) : (
            <Text style={styles.fareHint}>Calculating rental fare…</Text>
          )}
        </View>

        {bookingError ? <Text style={styles.errorText}>{bookingError}</Text> : null}
      </ScrollView>

      {/* Sticky Compact Footer */}
      <View style={styles.footer}>
        <View style={styles.footerMeta}>
          <Text style={styles.footerTop}>
            {selectedPkg.hours} · {selectedPkg.km}
          </Text>
          <Text style={styles.footerSub}>
            {quote ? `${formatInrPaise(quote.fare.totalChargePaise)} · ${selectedVehicle.label}` : 'Select pickup'}
          </Text>
        </View>
        <Pressable
          accessibilityRole="button"
          disabled={!quote?.quoteToken || bookMutation.isPending}
          onPress={() => bookMutation.mutate()}
          style={[
            styles.cta,
            (!quote?.quoteToken || bookMutation.isPending) && styles.ctaDisabled,
          ]}
        >
          <Text style={styles.ctaText}>
            {bookMutation.isPending ? 'Booking…' : 'Book Rental →'}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const p = colors.light;
const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { paddingHorizontal: 12, paddingTop: 6, paddingBottom: 16, gap: 8 },

  heroCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#99F6E4',
    borderRadius: radii.md,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  heroCopy: { flex: 1, gap: 4 },
  heroTitleRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  heroTitle: { fontSize: 13, fontWeight: '800', color: '#115E59', flex: 1 },
  heroBadge: { backgroundColor: '#0F766E', paddingHorizontal: 7, paddingVertical: 2, borderRadius: radii.full },
  heroBadgeText: { fontSize: 10, fontWeight: '800', color: '#FFFFFF' },
  pillRow: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  miniPill: { backgroundColor: '#FFFFFF', borderRadius: radii.full, paddingHorizontal: 7, paddingVertical: 2 },
  miniPillText: { fontSize: 10, fontWeight: '700', color: '#0F766E' },

  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    borderRadius: radii.md,
    padding: 10,
    gap: 7,
  },
  cardHeaderRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 6 },
  titleWithIcon: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  sectionTitle: { fontSize: 13.5, fontWeight: '800', color: p.onBackground },
  metaHint: { fontSize: 11, fontWeight: '700', color: p.onSurfaceVariant },
  changeText: { fontSize: 12, fontWeight: '800', color: '#0F766E' },

  pickupRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: '#F0FDFA',
    borderWidth: 1,
    borderColor: '#CCFBF1',
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  pickupRowEmpty: {
    backgroundColor: p.surfaceContainerLow,
    borderStyle: 'dashed',
    borderColor: '#0F766E',
  },
  pickupDot: { width: 10, height: 10, borderRadius: 5, backgroundColor: '#0F766E' },
  dropRowWrap: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dropRow: { flex: 1, backgroundColor: '#F8FAFC', borderColor: '#CBD5E1' },
  dropDot: { width: 10, height: 10, borderRadius: 2, backgroundColor: '#0F172A' },
  clearDropBtn: {
    paddingHorizontal: 9,
    height: 36,
    borderRadius: radii.sm,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    justifyContent: 'center',
  },
  clearDropText: { fontSize: 11, fontWeight: '700', color: p.onSurfaceVariant },
  pickupText: { flex: 1, fontSize: 12.5, fontWeight: '700', color: p.onBackground },
  pickupPlaceholder: { color: p.onSurfaceVariant, fontWeight: '500' },

  grid: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  pkgCard: {
    width: '48.8%',
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  pkgCardActive: {
    backgroundColor: '#0F172A',
    borderColor: '#0F172A',
  },
  pkgTopRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 4 },
  pkgHours: { fontSize: 16, fontWeight: '900', color: p.onBackground },
  pkgKm: { fontSize: 11, fontWeight: '600', color: p.onSurfaceVariant },
  pkgTextActive: { color: '#FFFFFF' },
  pkgSubActive: { color: '#CBD5E1' },
  pkgTag: { backgroundColor: '#CCFBF1', borderRadius: radii.full, paddingHorizontal: 6, paddingVertical: 1 },
  pkgTagActive: { backgroundColor: '#14B8A6' },
  pkgTagText: { fontSize: 8.5, fontWeight: '900', color: '#0F766E' },
  pkgTagTextActive: { color: '#FFFFFF' },

  vehicleRow: { gap: 6, paddingVertical: 2 },
  vehicleCard: {
    width: 78,
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1.5,
    borderColor: p.surfaceContainerHigh,
    borderRadius: radii.sm,
    paddingHorizontal: 6,
    paddingVertical: 6,
    gap: 1,
    position: 'relative',
  },
  vehicleCardActive: {
    backgroundColor: '#F0FDFA',
    borderColor: '#0F766E',
  },
  activeCheck: {
    position: 'absolute',
    top: 4,
    right: 4,
    width: 15,
    height: 15,
    borderRadius: 8,
    backgroundColor: '#0F766E',
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 2,
  },
  vehicleName: { fontSize: 11, fontWeight: '800', color: p.onBackground },
  vehicleNameActive: { color: '#0F766E' },
  vehicleSeats: { fontSize: 9.5, fontWeight: '600', color: p.onSurfaceVariant },
  vehicleSeatsActive: { color: '#0F766E' },

  handoverRow: { flexDirection: 'row', gap: 6 },
  handoverBtn: {
    flex: 1,
    backgroundColor: p.surfaceContainerLow,
    borderWidth: 1,
    borderColor: p.surfaceContainerHigh,
    borderRadius: radii.sm,
    paddingHorizontal: 10,
    paddingVertical: 8,
    gap: 2,
  },
  handoverBtnActive: {
    backgroundColor: '#0F766E',
    borderColor: '#0F766E',
  },
  handoverTitle: { fontSize: 12, fontWeight: '800', color: p.onBackground },
  handoverTitleActive: { color: '#FFFFFF' },
  handoverSub: { fontSize: 10, fontWeight: '600', color: p.onSurfaceVariant },
  handoverSubActive: { color: '#CCFBF1' },

  estimateCard: {
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: '#0F766E44',
    borderRadius: radii.md,
    padding: 10,
    gap: 8,
  },
  estimateHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  estimateSub: { fontSize: 10.5, fontWeight: '600', color: p.onSurfaceVariant },
  heroPrice: { fontSize: 18, fontWeight: '900', color: '#0F766E', fontVariant: ['tabular-nums'] },

  kpiRow: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: p.surfaceContainerLow,
    borderRadius: radii.sm,
    paddingVertical: 7,
  },
  kpiBox: { flex: 1, alignItems: 'center', gap: 1 },
  kpiLabel: { fontSize: 9, fontWeight: '800', color: p.onSurfaceVariant, letterSpacing: 0.4 },
  kpiVal: { fontSize: 12.5, fontWeight: '800', color: p.onBackground, fontVariant: ['tabular-nums'] },
  kpiDivider: { width: 1, height: 22, backgroundColor: p.surfaceContainerHigh },

  fareBody: { gap: 4 },
  fareHint: { fontSize: 11.5, color: p.onSurfaceVariant },
  fareRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  fareLabel: { fontSize: 11.5, color: p.onSurfaceVariant },
  fareVal: { fontSize: 11.5, fontWeight: '700', color: p.onBackground, fontVariant: ['tabular-nums'] },
  divider: { height: 1, backgroundColor: p.surfaceContainerHigh, marginVertical: 2 },
  totalLabel: { fontSize: 13, fontWeight: '800', color: p.onBackground },
  totalVal: { fontSize: 15, fontWeight: '900', color: '#0F766E', fontVariant: ['tabular-nums'] },
  overageBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#F0FDFA',
    borderRadius: radii.sm,
    paddingHorizontal: 8,
    paddingVertical: 6,
    marginTop: 2,
  },
  overageText: { fontSize: 11, fontWeight: '700', color: '#115E59', flex: 1 },
  errorText: { fontSize: 11.5, color: '#DC2626', fontWeight: '600' },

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
  footerTop: { fontSize: 12.5, fontWeight: '800', color: p.onBackground, fontVariant: ['tabular-nums'] },
  footerSub: { fontSize: 11, fontWeight: '600', color: p.onSurfaceVariant },
  cta: {
    backgroundColor: p.primary,
    borderRadius: radii.full,
    height: 44,
    paddingHorizontal: 20,
    alignItems: 'center',
    justifyContent: 'center',
  },
  ctaDisabled: { opacity: 0.45 },
  ctaText: { color: p.onPrimary, fontSize: 13.5, fontWeight: '800' },
});
