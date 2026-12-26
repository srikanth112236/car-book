import { useMutation, useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { ArrowRight, CheckCircle2, Package, Route, ShieldCheck, Users } from 'lucide-react-native';
import { useState } from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../../api/client';
import { useSession } from '../../auth/SessionContext';
import { ScreenHeader } from '../../components/ScreenHeader';
import { PrimaryButton } from '../../components/ui/Primitives';
import { colors, fonts, radii, spacing } from '../../theme/tokens';
import { useI18n } from '../../lib/i18n';

const p = colors.light;

type Breakdown = {
  currency: string;
  ridePayablePaise: number;
  fareBeforeDiscountPaise: number;
  rideDiscountPaise: number;
  parcelTotalPaise: number;
  combinedTotalPaise: number;
  pricingRule: string;
  disclosure: string;
};

type CombinedQuote = {
  combinedQuote: { rideQuoteToken: string; parcelQuoteToken: string; expiresAt: string };
  breakdown: Breakdown;
  capacityKg: number;
  sequence: { key: string; label: string; leg: string }[];
  disclosure: string;
};

type CombinedStep = {
  key: string;
  label: string;
  leg: string;
  proof: boolean;
  status: 'completed' | 'active' | 'pending';
};

type CombinedTrip = {
  combinedId: string;
  rideId: string;
  jobId: string;
  status: string;
  rideStatus: string;
  parcelStatus: string;
  steps: CombinedStep[];
  fareBreakdown: Breakdown;
  disclosure: string;
  riderId?: string;
  cancellation?: Record<string, any>;
  parcel?: { trackingUrl?: string };
};

function friendly(error: unknown): string {
  return error instanceof Error ? error.message : 'Request failed. Please retry.';
}

export default function RideCombinedScreen() {
  const { t } = useI18n();
  const params = useLocalSearchParams<{
    pickupLat?: string;
    pickupLng?: string;
    pickupLabel?: string;
    dropLat?: string;
    dropLng?: string;
    dropLabel?: string;
    vehicleClass?: string;
    paymentMode?: string;
  }>();
  const { user } = useSession();
  const vehicleClass = String(params.vehicleClass || 'CAB_SUV').toUpperCase();
  const pickupLat = Number(params.pickupLat) || 17.4401;
  const pickupLng = Number(params.pickupLng) || 78.3489;
  const dropLat = Number(params.dropLat) || 17.4565;
  const dropLng = Number(params.dropLng) || 78.3908;
  const pickupLabel = params.pickupLabel || 'Pickup point';
  const dropLabel = params.dropLabel || 'Drop point';

  const [pickupPincode, setPickupPincode] = useState('500081');
  const [dropPincode, setDropPincode] = useState('500034');
  const [parcelCategory, setParcelCategory] = useState('small_parcel');
  const [weightKg, setWeightKg] = useState('5');
  const [description, setDescription] = useState('');
  const [receiverName, setReceiverName] = useState(user?.name || '');
  const [receiverPhone, setReceiverPhone] = useState('');
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [quote, setQuote] = useState<CombinedQuote | null>(null);
  const [activeRideId, setActiveRideId] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const quoteMutation = useMutation({
    mutationFn: () =>
      api<CombinedQuote>('/portal/rides/combined/quote', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          pickup: { lat: pickupLat, lng: pickupLng, label: pickupLabel, pincode: pickupPincode.trim() },
          drop: { lat: dropLat, lng: dropLng, label: dropLabel, pincode: dropPincode.trim() },
          vehicleClass,
          paymentMode: params.paymentMode === 'cash' ? 'cash' : 'online',
          parcel: {
            category: parcelCategory,
            description: description.trim() || 'Parcel',
            weightKg: Math.max(0.1, Number(weightKg) || 1),
            quantity: 1,
            dimensionsCm: { lengthCm: 25, widthCm: 20, heightCm: 15 },
            prohibitedAttestation: true,
          },
        },
      }),
    onSuccess: (res) => {
      setError(null);
      setMessage(null);
      setQuote(res);
    },
    onError: (err) => {
      setQuote(null);
      setError(friendly(err));
    },
  });

  const createMutation = useMutation({
    mutationFn: () => {
      if (!quote) throw new Error('Get a combined quote first.');
      return api<CombinedTrip>('/portal/rides/combined', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          rideQuoteToken: quote.combinedQuote.rideQuoteToken,
          parcelQuoteToken: quote.combinedQuote.parcelQuoteToken,
          contact: { name: receiverName.trim(), phone: receiverPhone.replace(/\D+/g, '').slice(-10) },
          termsAccepted: true,
          paymentMode: params.paymentMode === 'cash' ? 'cash' : 'online',
        },
      });
    },
    onSuccess: (res) => {
      setError(null);
      setMessage('Ride + Parcel booked. One pilot handles both legs sequentially.');
      setActiveRideId(res.rideId);
      setQuote(null);
    },
    onError: (err) => setError(friendly(err)),
  });

  const tripQuery = useQuery({
    queryKey: ['ride-combined', activeRideId],
    enabled: Boolean(activeRideId),
    queryFn: () => api<CombinedTrip>(`/portal/rides/${activeRideId}/combined`),
    refetchInterval: (query) =>
      query.state.data?.status === 'completed' ||
      query.state.data?.status === 'cancelled' ||
      query.state.data?.status === 'partially_completed'
        ? false
        : 4000,
  });
  const trip = tripQuery.data ?? null;

  const cancelMutation = useMutation({
    mutationFn: () =>
      api<CombinedTrip>(`/portal/rides/${activeRideId}/combined/cancel`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
      }),
    onSuccess: (res) => {
      setError(null);
      setMessage('Combined trip cancelled before pickup. Both legs cancelled under policy.');
      void tripQuery.refetch();
      void res;
    },
    onError: (err) => setError(friendly(err)),
  });

  const pincodeOk = /^[1-9][0-9]{5}$/.test(pickupPincode.trim()) && /^[1-9][0-9]{5}$/.test(dropPincode.trim());
  const contactOk = receiverName.trim().length >= 2 && /^[6-9][0-9]{9}$/.test(receiverPhone.replace(/\D+/g, '').slice(-10));

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      <ScreenHeader title={t('ridePlusParcel')} subtitle="One pilot, sequential ride + parcel" />
      <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
        {!trip ? (
          <>
            <View style={styles.heroCard}>
              <View style={styles.badge}>
                <Package color={p.primary} size={13} strokeWidth={2.4} />
                <Text style={styles.badgeText}>RIDE + SEND PARCEL</Text>
              </View>
              <Text style={styles.heroTitle}>{pickupLabel} to {dropLabel}</Text>
              <Text style={styles.heroMeta}>
                Vehicle {vehicleClass.replace(/_/g, ' ')} — pickup passenger, then parcel (OTP + photo
                proof), drop passenger, then deliver parcel (OTP + proof). Combined completes only
                when both legs verify.
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Parcel details</Text>
              <Text style={styles.label}>Parcel pickup pincode</Text>
              <TextInput
                accessibilityLabel="Parcel pickup pincode"
                value={pickupPincode}
                onChangeText={(text) => {
                  setPickupPincode(text);
                  setQuote(null);
                }}
                keyboardType="number-pad"
                maxLength={6}
                style={styles.input}
                placeholder="500081"
                placeholderTextColor={p.outline}
              />
              <Text style={styles.label}>Parcel drop pincode</Text>
              <TextInput
                accessibilityLabel="Parcel drop pincode"
                value={dropPincode}
                onChangeText={(text) => {
                  setDropPincode(text);
                  setQuote(null);
                }}
                keyboardType="number-pad"
                maxLength={6}
                style={styles.input}
                placeholder="500034"
                placeholderTextColor={p.outline}
              />
              <View style={styles.row}>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Weight (kg)</Text>
                  <TextInput
                    accessibilityLabel="Parcel weight kg"
                    value={weightKg}
                    onChangeText={(text) => {
                      setWeightKg(text);
                      setQuote(null);
                    }}
                    keyboardType="decimal-pad"
                    style={styles.input}
                  />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.label}>Category</Text>
                  <TextInput
                    accessibilityLabel="Parcel category"
                    value={parcelCategory}
                    onChangeText={(text) => {
                      setParcelCategory(text);
                      setQuote(null);
                    }}
                    autoCapitalize="none"
                    style={styles.input}
                  />
                </View>
              </View>
              <Text style={styles.label}>Parcel description</Text>
              <TextInput
                accessibilityLabel="Parcel description"
                value={description}
                onChangeText={(text) => {
                  setDescription(text);
                  setQuote(null);
                }}
                placeholder="Documents, books, box..."
                placeholderTextColor={p.outline}
                maxLength={200}
                style={styles.input}
              />
              <Text style={styles.label}>Receiver name</Text>
              <TextInput
                accessibilityLabel="Receiver name"
                value={receiverName}
                onChangeText={(text) => {
                  setReceiverName(text);
                  setQuote(null);
                }}
                style={styles.input}
                placeholder="Receiver name"
                placeholderTextColor={p.outline}
              />
              <Text style={styles.label}>Receiver mobile</Text>
              <TextInput
                accessibilityLabel="Receiver mobile number"
                value={receiverPhone}
                onChangeText={(text) => {
                  setReceiverPhone(text);
                  setQuote(null);
                }}
                keyboardType="phone-pad"
                maxLength={13}
                style={styles.input}
                placeholder="10-digit mobile"
                placeholderTextColor={p.outline}
              />
              <Text style={styles.hint}>
                Parcel pickup is at your ride pickup; parcel drop is at your ride drop. Car boot
                capacity applies (CAB_ECONOMY 10 kg, CAB_MINI 12 kg, CAB_PRIME 20 kg, CAB_SUV 35 kg).
              </Text>
              <PrimaryButton
                label={quoteMutation.isPending ? 'Calculating...' : 'Get combined fare'}
                loading={quoteMutation.isPending}
                disabled={!pincodeOk}
                onPress={() => quoteMutation.mutate()}
              />
            </View>

            {quote ? (
              <View style={styles.card}>
                <Text style={styles.sectionTitle}>Combined fare breakdown</Text>
                <View style={styles.breakdownRow}>
                  <Text style={styles.meta}>Ride fare before discount</Text>
                  <Text style={styles.value}>{formatInrPaise(quote.breakdown.fareBeforeDiscountPaise)}</Text>
                </View>
                {quote.breakdown.rideDiscountPaise > 0 ? (
                  <View style={styles.breakdownRow}>
                    <Text style={styles.meta}>Instant ride discount</Text>
                    <Text style={[styles.value, { color: '#047857' }]}>
                      -{formatInrPaise(quote.breakdown.rideDiscountPaise)}
                    </Text>
                  </View>
                ) : null}
                <View style={styles.breakdownRow}>
                  <Text style={styles.meta}>Ride payable</Text>
                  <Text style={styles.value}>{formatInrPaise(quote.breakdown.ridePayablePaise)}</Text>
                </View>
                <View style={styles.breakdownRow}>
                  <Text style={styles.meta}>Parcel delivery (locked quote)</Text>
                  <Text style={styles.value}>{formatInrPaise(quote.breakdown.parcelTotalPaise)}</Text>
                </View>
                <View style={styles.totalRow}>
                  <Text style={styles.totalLabel}>Combined total</Text>
                  <Text style={styles.totalValue}>{formatInrPaise(quote.breakdown.combinedTotalPaise)}</Text>
                </View>
                <Text style={styles.hint}>{quote.breakdown.disclosure}</Text>
                <View style={styles.sequenceBox}>
                  {quote.sequence.map((step, index) => (
                    <Text key={step.key} style={styles.sequenceLine}>
                      {index + 1}. {step.label}
                    </Text>
                  ))}
                </View>
                <View style={styles.termsRow}>
                  <Switch
                    accessibilityLabel="Accept combined trip terms"
                    value={termsAccepted}
                    onValueChange={setTermsAccepted}
                    trackColor={{ false: '#CBD5E1', true: p.primary }}
                  />
                  <Text style={[styles.hint, { flex: 1 }]}>
                    I accept the combined trip terms and the partial cancellation/failure policy.
                  </Text>
                </View>
                <PrimaryButton
                  label={createMutation.isPending ? 'Booking...' : 'Book Ride + Parcel'}
                  loading={createMutation.isPending}
                  disabled={!contactOk || !termsAccepted || createMutation.isPending}
                  onPress={() => createMutation.mutate()}
                />
              </View>
            ) : null}
          </>
        ) : (
          <>
            <View style={styles.heroCard}>
              <Text style={styles.badgeText}>COMBINED TRIP</Text>
              <Text style={styles.heroTitle}>{trip.status.replace(/_/g, ' ').toUpperCase()}</Text>
              <Text style={styles.heroMeta}>
                Ride: {trip.rideStatus.replace(/_/g, ' ')} | Parcel: {trip.parcelStatus.replace(/_/g, ' ')}
              </Text>
              <Text style={styles.heroHint}>
                Completed only when both legs are verified (ride completed + parcel delivered).
              </Text>
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Sequential stops</Text>
              {trip.steps.map((step, index) => (
                <View key={step.key} style={styles.stepRow}>
                  {step.status === 'completed' ? (
                    <CheckCircle2 color="#047857" size={18} strokeWidth={2.4} />
                  ) : (
                    <Route color={step.status === 'active' ? p.primary : p.outline} size={18} strokeWidth={2.3} />
                  )}
                  <View style={{ flex: 1 }}>
                    <Text style={styles.stepTitle}>
                      {index + 1}. {step.label}
                    </Text>
                    <Text style={styles.hint}>
                      {step.leg === 'parcel' ? 'Parcel leg' : 'Passenger leg'} — {step.status}
                      {step.proof ? ' (photo proof required)' : ' (OTP)'}
                    </Text>
                  </View>
                </View>
              ))}
            </View>

            <View style={styles.card}>
              <Text style={styles.sectionTitle}>Combined fare</Text>
              <View style={styles.breakdownRow}>
                <Text style={styles.meta}>Ride</Text>
                <Text style={styles.value}>{formatInrPaise(trip.fareBreakdown.ridePayablePaise)}</Text>
              </View>
              <View style={styles.breakdownRow}>
                <Text style={styles.meta}>Parcel</Text>
                <Text style={styles.value}>{formatInrPaise(trip.fareBreakdown.parcelTotalPaise)}</Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Combined total</Text>
                <Text style={styles.totalValue}>{formatInrPaise(trip.fareBreakdown.combinedTotalPaise)}</Text>
              </View>
              <Text style={styles.hint}>{trip.fareBreakdown.disclosure}</Text>
            </View>

            <View style={styles.actionsRow}>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push('/ride/active' as any)}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              >
                <Users color={p.primary} size={16} strokeWidth={2.3} />
                <Text style={styles.actionText}>Track ride</Text>
              </Pressable>
              <Pressable
                accessibilityRole="button"
                onPress={() => router.push(`/parcel/${encodeURIComponent(trip.jobId)}` as any)}
                style={({ pressed }) => [styles.actionBtn, pressed && styles.pressed]}
              >
                <Package color={p.primary} size={16} strokeWidth={2.3} />
                <Text style={styles.actionText}>Track parcel</Text>
                <ArrowRight color={p.primary} size={14} strokeWidth={2.4} />
              </Pressable>
            </View>

            {['searching_captain', 'assigned'].includes(trip.status) ? (
              <Pressable
                accessibilityRole="button"
                disabled={cancelMutation.isPending}
                onPress={() => cancelMutation.mutate()}
                style={({ pressed }) => [styles.cancelBtn, pressed && styles.pressed]}
              >
                <Text style={styles.cancelText}>
                  {cancelMutation.isPending ? 'Cancelling...' : 'Cancel combined trip (before pickup)'}
                </Text>
              </Pressable>
            ) : null}

            <View style={styles.card}>
              <View style={styles.row}>
                <ShieldCheck color={p.primary} size={16} strokeWidth={2.3} />
                <Text style={[styles.sectionTitle, { flex: 1 }]}>Partial failure / cancel policy</Text>
              </View>
              <Text style={styles.hint}>{trip.disclosure}</Text>
            </View>
            {tripQuery.error ? <Text style={styles.errorText}>{friendly(tripQuery.error)}</Text> : null}
          </>
        )}

        {message ? <Text style={styles.okText}>{message}</Text> : null}
        {error ? <Text style={styles.errorText}>{error}</Text> : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: p.background },
  scroll: { padding: spacing.pageMargin, gap: spacing.md, paddingBottom: 40 },
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.xl,
    padding: spacing.lg,
    gap: spacing.sm,
    borderWidth: 1,
    borderColor: '#E1E8E2',
  },
  heroCard: { backgroundColor: p.primary, borderRadius: radii.xl, padding: spacing.xl, gap: 6 },
  badge: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: '#ECFDF5',
    borderRadius: radii.full,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  badgeText: { fontFamily: fonts.extrabold, fontSize: 10.5, color: p.primary, letterSpacing: 0.7 },
  heroTitle: { fontFamily: fonts.extrabold, fontSize: 19, color: p.onPrimary },
  heroMeta: { fontFamily: fonts.medium, fontSize: 12.5, color: '#D1FAE5', lineHeight: 17 },
  heroHint: { fontFamily: fonts.medium, fontSize: 11.5, color: '#A7F3D0', lineHeight: 16 },
  sectionTitle: { fontFamily: fonts.extrabold, fontSize: 15, color: p.onBackground },
  label: { fontFamily: fonts.bold, fontSize: 11.5, color: p.onSurfaceVariant },
  input: {
    minHeight: 48,
    borderRadius: radii.md,
    backgroundColor: '#F3F6F4',
    paddingHorizontal: 12,
    fontFamily: fonts.semibold,
    fontSize: 14,
    color: p.onSurface,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  meta: { flex: 1, fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant },
  value: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface, fontVariant: ['tabular-nums'] },
  hint: { fontFamily: fonts.regular, fontSize: 11.5, color: p.onSurfaceVariant, lineHeight: 16 },
  breakdownRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  totalRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    borderTopWidth: 1,
    borderTopColor: '#E1E8E2',
    paddingTop: 8,
  },
  totalLabel: { fontFamily: fonts.extrabold, fontSize: 14, color: p.onBackground },
  totalValue: { fontFamily: fonts.extrabold, fontSize: 17, color: p.primary, fontVariant: ['tabular-nums'] },
  sequenceBox: { backgroundColor: '#F4F8F5', borderRadius: radii.md, padding: 10, gap: 4 },
  sequenceLine: { fontFamily: fonts.semibold, fontSize: 12, color: p.onSurface },
  termsRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  stepRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 9, paddingVertical: 4 },
  stepTitle: { fontFamily: fonts.bold, fontSize: 13, color: p.onSurface },
  actionsRow: { flexDirection: 'row', gap: 10 },
  actionBtn: {
    flex: 1,
    minHeight: 48,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: '#A7F3D0',
    backgroundColor: '#ECFDF5',
  },
  actionText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  cancelBtn: {
    minHeight: 48,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.error,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cancelText: { fontFamily: fonts.bold, fontSize: 13, color: p.error },
  okText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.primary },
  errorText: { fontFamily: fonts.semibold, fontSize: 12.5, color: p.error },
  pressed: { opacity: 0.85 },
});
