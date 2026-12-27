import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Image } from 'expo-image';
import * as ImagePicker from 'expo-image-picker';
import { router } from 'expo-router';
import {
  ArrowLeft,
  Camera,
  CheckCircle2,
  MapPin,
  RotateCcw,
  ScanLine,
  ShieldCheck,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../components/parcel/parcelTheme';
import { ASSETS_3D } from '../constants/assets3d';
import { useParcelSync } from '../hooks/useParcelSync';
import { useCaptainI18n } from '../lib/language';

type DeliveryJob = {
  jobId?: string;
  id?: string;
  status: string;
  packageSize?: string;
  weightKg?: number;
  receiverName?: string;
  codAmountPaise?: number;
  pickupAddress?: string;
  dropAddress?: string;
  combined?: { combinedId?: string; rideId?: string; status?: string };
};

function shortTag(raw?: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean) return '#JOB';
  return `#${clean.length > 9 ? clean.slice(-9) : clean}`;
}

export default function CaptainDeliveryJobScreen() {
  const { t } = useCaptainI18n();
  const qc = useQueryClient();
  const [otp, setOtp] = useState('');
  const [codCollected, setCodCollected] = useState(false);
  const [photoUri, setPhotoUri] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const [message, setMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { isLive: parcelWsLive } = useParcelSync();

  const jobQuery = useQuery({
    queryKey: ['captain-active-delivery'],
    refetchInterval: parcelWsLive ? 30_000 : 4_000,
    queryFn: () => api<DeliveryJob | null>('/rider/jobs/active'),
  });

  const job = jobQuery.data;
  const jobId = job?.jobId || job?.id || '';
  const hasCod = typeof job?.codAmountPaise === 'number' && job.codAmountPaise > 0;
  const isPickupStage = [
    'assigned',
    'accepted',
    'rider_assigned',
    'en_route_pickup',
    'arrived_pickup',
  ].includes(String(job?.status ?? ''));

  const captureProof = async (stage: 'pickup' | 'delivery') => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (perm.status !== 'granted') {
      setErrorMsg('Camera permission is required to capture proof photo.');
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ['images'],
      quality: 0.6,
      base64: true,
    });
    if (result.canceled || !result.assets?.[0]) return;
    const asset = result.assets[0];
    setPhotoUri(asset.uri);
    if (!jobId) return;
    if (!asset.base64) {
      setErrorMsg('Could not read captured photo data. Please try again.');
      return;
    }
    const apiStage = stage === 'delivery' ? 'drop' : 'pickup';
    const mimeType =
      asset.mimeType === 'image/png' || asset.mimeType === 'image/webp'
        ? asset.mimeType
        : 'image/jpeg';
    try {
      await api(`/rider/jobs/${jobId}/proof/media`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          stage: apiStage,
          kind: 'photo',
          fileName: asset.fileName || `${apiStage}-proof.jpg`,
          mimeType,
          dataBase64: asset.base64,
        },
      });
      setErrorMsg(null);
      setMessage(`${stage === 'pickup' ? 'Pickup' : 'Delivery'} proof photo recorded.`);
    } catch (err: unknown) {
      const msg = err instanceof Error ? err.message : 'Proof upload failed.';
      setErrorMsg(msg);
    }
  };

  const verifyMutation = useMutation({
    mutationFn: (stage: 'pickup-verify' | 'deliver-verify') =>
      api(`/rider/jobs/${jobId}/${stage}`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body:
          stage === 'deliver-verify'
            ? { otp: otp.trim(), ...(hasCod ? { codCollected } : {}) }
            : { otp: otp.trim() },
      }),
    onSuccess: (_res, stage) => {
      setOtp('');
      setPhotoUri(null);
      setErrorMsg(null);
      setMessage(stage === 'pickup-verify' ? 'Pickup verified!' : 'Delivery completed!');
      void qc.invalidateQueries({ queryKey: ['captain-active-delivery'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const rtoMutation = useMutation({
    mutationFn: () =>
      api(`/rider/jobs/${jobId}/rto`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: { reason: reason.trim() || 'Receiver unavailable' },
      }),
    onSuccess: () => {
      setErrorMsg(null);
      setMessage('Return to origin (RTO) initiated.');
      void qc.invalidateQueries({ queryKey: ['captain-active-delivery'] });
    },
    onError: (err: Error) => setErrorMsg(err.message),
  });

  const validOtp = /^[0-9]{4,6}$/.test(otp.trim());
  const canVerify =
    validOtp && !verifyMutation.isPending && (isPickupStage || !hasCod || codCollected);

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Curved Obsidian Header */}
      <View style={styles.hero}>
        <View style={styles.topBar}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Go back"
            onPress={() => router.back()}
            style={styles.backBtn}
          >
            <ArrowLeft color={PARCEL_COLORS.white} size={20} strokeWidth={2.2} />
          </Pressable>
          <View style={styles.headerTextWrap}>
            <Text style={styles.headerTitle}>{t('parcelHandover')}</Text>
            <Text style={styles.headerSub}>Box scan, proof photo &amp; OTP</Text>
          </View>
          <View style={styles.badgeCircle}>
            <ScanLine color={PARCEL_COLORS.accent} size={18} strokeWidth={2.2} />
          </View>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        keyboardShouldPersistTaps="handled"
        showsVerticalScrollIndicator={false}
      >
        {jobQuery.isLoading ? (
          <View style={styles.centerCard}>
            <ActivityIndicator color={PARCEL_COLORS.accent} />
          </View>
        ) : null}

        {jobQuery.isError && !jobQuery.isLoading ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyTitle}>Could not load parcel job</Text>
            <Text style={styles.emptySub}>
              {jobQuery.error instanceof Error
                ? jobQuery.error.message
                : 'Check your connection and try again.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              onPress={() => void jobQuery.refetch()}
              style={styles.backBtn}
            >
              <Text style={{ color: PARCEL_COLORS.white, fontWeight: '700' }}>Retry</Text>
            </Pressable>
          </View>
        ) : null}

        {!job && !jobQuery.isLoading && !jobQuery.isError ? (
          <View style={styles.emptyCard}>
            <Image
              source={PARCEL_ASSETS.emptyParcel}
              style={styles.emptyImg}
              contentFit="contain"
              transition={200}
            />
            <Text style={styles.emptyTitle}>No active parcel job</Text>
            <Text style={styles.emptySub}>
              Stay online to receive pickup requests. Parcel proof scanning and OTP handoff appear here.
            </Text>
          </View>
        ) : null}

        {job ? (
          <>
            {job.combined && ['rider_assigned', 'en_route_pickup', 'arrived_pickup', 'picked_up', 'in_transit', 'arrived_drop'].includes(String(job.status)) ? (
              <View style={styles.combinedBanner}>
                <Text style={styles.combinedTitle}>COMBINED RIDE + PARCEL</Text>
                <Text style={styles.combinedText}>
                  Sequence: 1 passenger pickup OTP, 2 parcel pickup OTP + photo proof (this screen),
                  3 passenger drop OTP + payment, 4 parcel delivery OTP + proof (this screen). The
                  passenger ride must be picked up before parcel pickup and completed before parcel
                  delivery.
                </Text>
              </View>
            ) : null}
            {/* Active Job Summary Card */}
            <View style={styles.card}>
              <View style={styles.summaryRow}>
                <View style={{ flex: 1, gap: 4 }}>
                  <View style={styles.idRow}>
                    <Text style={styles.idText}>{shortTag(jobId)}</Text>
                    <View style={styles.statusPill}>
                      <Text style={styles.statusPillText}>
                        {job.status.replace(/_/g, ' ')}
                      </Text>
                    </View>
                  </View>
                  <Text style={styles.meta}>
                    {(job.packageSize || 'parcel').toUpperCase()}
                    {job.weightKg ? ` · ${job.weightKg} kg` : ''}
                    {job.receiverName ? ` · ${job.receiverName}` : ''}
                  </Text>
                </View>
                <Image
                  source={PARCEL_ASSETS.boxStack}
                  style={styles.boxThumb}
                  contentFit="contain"
                />
              </View>

              {job.pickupAddress ? (
                <View style={styles.addrRow}>
                  <MapPin color={PARCEL_COLORS.obsidian} size={14} strokeWidth={2.2} />
                  <Text style={styles.addrText} numberOfLines={1}>
                    Pickup: {job.pickupAddress}
                  </Text>
                </View>
              ) : null}
              {job.dropAddress ? (
                <View style={styles.addrRow}>
                  <MapPin color={PARCEL_COLORS.accent} size={14} strokeWidth={2.2} />
                  <Text style={styles.addrText} numberOfLines={1}>
                    Drop: {job.dropAddress}
                  </Text>
                </View>
              ) : null}
            </View>

            {/* Box Scan & Proof Photo Frame (Img 5 L style) */}
            <View style={styles.card}>
              <View style={styles.stepHeader}>
                <View style={styles.stepBadge}>
                  <Text style={styles.stepBadgeText}>1</Text>
                </View>
                <Text style={styles.sectionTitle}>
                  {isPickupStage ? 'Pickup' : 'Delivery'} Box Proof Scan
                </Text>
              </View>

              <View style={styles.frameOuter}>
                <View style={[styles.corner, styles.cTL]} />
                <View style={[styles.corner, styles.cTR]} />
                <View style={[styles.corner, styles.cBL]} />
                <View style={[styles.corner, styles.cBR]} />

                <View style={styles.viewfinder}>
                  {photoUri ? (
                    <Image
                      source={{ uri: photoUri }}
                      style={styles.preview}
                      contentFit="cover"
                      accessibilityLabel="Captured proof photo"
                    />
                  ) : (
                    <View style={styles.placeholderBox}>
                      <Camera color={PARCEL_COLORS.obsidian} size={38} strokeWidth={1.8} />
                      <Text style={styles.placeholderText}>
                        Capture parcel box &amp; label clearly inside frame
                      </Text>
                    </View>
                  )}
                </View>
              </View>

              <Pressable
                accessibilityRole="button"
                onPress={() => captureProof(isPickupStage ? 'pickup' : 'delivery')}
                style={({ pressed }) => [styles.scanBtn, pressed && styles.pressed]}
              >
                <Camera color={PARCEL_COLORS.white} size={17} strokeWidth={2.2} />
                <Text style={styles.scanBtnText}>
                  {photoUri ? 'Retake Proof Photo' : 'Capture Proof Photo'}
                </Text>
              </Pressable>
            </View>

            {/* COD Collection */}
            {hasCod && !isPickupStage ? (
              <View style={styles.codCard}>
                <View style={styles.codHeader}>
                  <ShieldCheck color={PARCEL_COLORS.accentDark} size={18} strokeWidth={2.2} />
                  <Text style={styles.codTitle}>
                    Collect COD: {formatInrPaise(job.codAmountPaise!)}
                  </Text>
                </View>
                <View style={styles.switchRow}>
                  <Text style={styles.codMeta}>Collected exact cash from receiver</Text>
                  <Switch
                    value={codCollected}
                    onValueChange={setCodCollected}
                    trackColor={{ false: PARCEL_COLORS.border, true: PARCEL_COLORS.accent }}
                    thumbColor={PARCEL_COLORS.white}
                  />
                </View>
              </View>
            ) : null}

            {/* OTP Verify Card */}
            <View style={styles.card}>
              <View style={styles.stepHeader}>
                <View style={styles.stepBadge}>
                  <Text style={styles.stepBadgeText}>2</Text>
                </View>
                <Text style={styles.sectionTitle}>
                  Enter {isPickupStage ? 'Pickup' : 'Delivery'} OTP
                </Text>
              </View>

              <TextInput
                accessibilityLabel="Delivery OTP"
                keyboardType="number-pad"
                maxLength={6}
                value={otp}
                onChangeText={setOtp}
                placeholder="4–6 digits"
                placeholderTextColor={PARCEL_COLORS.textTertiary}
                style={styles.otpInput}
              />

              <Pressable
                accessibilityRole="button"
                disabled={!canVerify}
                onPress={() =>
                  verifyMutation.mutate(isPickupStage ? 'pickup-verify' : 'deliver-verify')
                }
                style={({ pressed }) => [
                  styles.cta,
                  !canVerify && styles.disabled,
                  pressed && styles.pressed,
                ]}
              >
                {verifyMutation.isPending ? (
                  <ActivityIndicator color={PARCEL_COLORS.white} />
                ) : (
                  <Text style={styles.ctaText}>
                    {isPickupStage ? 'Verify Pickup OTP' : 'Verify & Complete Delivery'}
                  </Text>
                )}
              </Pressable>
            </View>

            {/* RTO Card */}
            <View style={styles.card}>
              <View style={styles.stepHeader}>
                <Image
                  source={ASSETS_3D.mascot.rtoReturn}
                  style={{ width: 42, height: 42, borderRadius: 12 }}
                  contentFit="contain"
                />
                <RotateCcw color={PARCEL_COLORS.danger} size={16} strokeWidth={2.2} />
                <Text style={styles.sectionTitle}>Return to Origin (RTO)</Text>
              </View>
              <TextInput
                accessibilityLabel="RTO reason"
                placeholder="Reason (e.g. receiver unavailable)"
                placeholderTextColor={PARCEL_COLORS.textTertiary}
                value={reason}
                onChangeText={setReason}
                style={styles.input}
              />
              <Pressable
                accessibilityRole="button"
                disabled={rtoMutation.isPending}
                onPress={() => rtoMutation.mutate()}
                style={({ pressed }) => [styles.rtoBtn, pressed && styles.pressed]}
              >
                <Text style={styles.rtoText}>Initiate RTO</Text>
              </Pressable>
            </View>
          </>
        ) : null}

        {message ? (
          <View style={styles.okBox}>
            <CheckCircle2 color={PARCEL_COLORS.success} size={16} strokeWidth={2.4} />
            <Text style={styles.okText}>{message}</Text>
          </View>
        ) : null}

        {errorMsg ? (
          <View style={styles.errBox}>
            <Text style={styles.errorText}>{errorMsg}</Text>
          </View>
        ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  combinedBanner: {
    backgroundColor: '#FEF3C7',
    borderRadius: PARCEL_RADIUS.lg,
    borderWidth: 1,
    borderColor: '#F59E0B',
    padding: 12,
    gap: 4,
  },
  combinedTitle: {
    fontFamily: 'sans-serif',
    fontSize: 11,
    fontWeight: '900',
    color: '#92400E',
    letterSpacing: 0.6,
  },
  combinedText: { fontSize: 12, fontWeight: '600', color: '#78350F', lineHeight: 17 },
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  hero: {
    backgroundColor: PARCEL_COLORS.obsidian,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 18,
    borderBottomLeftRadius: PARCEL_RADIUS.xl,
    borderBottomRightRadius: PARCEL_RADIUS.xl,
  },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  backBtn: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: PARCEL_COLORS.obsidianElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerTextWrap: {
    flex: 1,
  },
  headerTitle: {
    color: PARCEL_COLORS.white,
    fontSize: 18,
    fontWeight: '800',
  },
  headerSub: {
    color: PARCEL_COLORS.textOnDarkMuted,
    fontSize: 12,
    fontWeight: '600',
  },
  badgeCircle: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: PARCEL_COLORS.obsidianElevated,
    alignItems: 'center',
    justifyContent: 'center',
  },
  scroll: {
    flexGrow: 1,
    backgroundColor: PARCEL_COLORS.surface,
    padding: 16,
    gap: 14,
    paddingBottom: 36,
  },
  centerCard: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.xl,
    padding: 32,
    alignItems: 'center',
  },
  emptyCard: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.xl,
    padding: 26,
    alignItems: 'center',
    gap: 10,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    ...PARCEL_SHADOWS.card,
  },
  emptyImg: {
    width: 140,
    height: 120,
  },
  emptyTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 17,
    fontWeight: '800',
  },
  emptySub: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 19,
    maxWidth: 260,
  },
  card: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.lg,
    padding: 16,
    gap: 12,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
    ...PARCEL_SHADOWS.card,
  },
  summaryRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  idRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  idText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 15,
    fontWeight: '800',
    fontVariant: ['tabular-nums'],
  },
  statusPill: {
    backgroundColor: PARCEL_COLORS.accentSoft,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: PARCEL_RADIUS.pill,
  },
  statusPillText: {
    color: PARCEL_COLORS.accentDark,
    fontSize: 10.5,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  meta: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  boxThumb: {
    width: 52,
    height: 52,
  },
  addrRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  addrText: {
    flex: 1,
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12.5,
    fontWeight: '600',
  },
  stepHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  stepBadge: {
    width: 24,
    height: 24,
    borderRadius: 12,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepBadgeText: {
    color: PARCEL_COLORS.white,
    fontSize: 12,
    fontWeight: '800',
  },
  sectionTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 14.5,
    fontWeight: '800',
  },
  frameOuter: {
    height: 190,
    padding: 8,
    position: 'relative',
  },
  corner: {
    position: 'absolute',
    width: 24,
    height: 24,
    borderColor: PARCEL_COLORS.obsidian,
    borderWidth: 2.5,
  },
  cTL: { top: 0, left: 0, borderRightWidth: 0, borderBottomWidth: 0, borderTopLeftRadius: 16 },
  cTR: { top: 0, right: 0, borderLeftWidth: 0, borderBottomWidth: 0, borderTopRightRadius: 16 },
  cBL: { bottom: 0, left: 0, borderRightWidth: 0, borderTopWidth: 0, borderBottomLeftRadius: 16 },
  cBR: { bottom: 0, right: 0, borderLeftWidth: 0, borderTopWidth: 0, borderBottomRightRadius: 16 },
  viewfinder: {
    flex: 1,
    borderRadius: PARCEL_RADIUS.md,
    backgroundColor: PARCEL_COLORS.surfaceMuted,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
  },
  preview: {
    width: '100%',
    height: '100%',
  },
  placeholderBox: {
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 24,
  },
  placeholderText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12.5,
    textAlign: 'center',
    fontWeight: '600',
  },
  scanBtn: {
    height: 48,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.obsidian,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  scanBtnText: {
    color: PARCEL_COLORS.white,
    fontSize: 14,
    fontWeight: '800',
  },
  codCard: {
    backgroundColor: PARCEL_COLORS.accentSoft,
    borderRadius: PARCEL_RADIUS.lg,
    padding: 15,
    gap: 8,
    borderWidth: 1,
    borderColor: '#FFD5C2',
  },
  codHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
  },
  codTitle: {
    color: PARCEL_COLORS.accentDark,
    fontSize: 14.5,
    fontWeight: '800',
  },
  codMeta: {
    flex: 1,
    color: PARCEL_COLORS.textPrimary,
    fontSize: 13,
    fontWeight: '600',
  },
  switchRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    gap: 10,
  },
  otpInput: {
    minHeight: 52,
    borderRadius: PARCEL_RADIUS.md,
    backgroundColor: PARCEL_COLORS.surface,
    paddingHorizontal: 16,
    fontSize: 22,
    fontWeight: '800',
    letterSpacing: 6,
    textAlign: 'center',
    color: PARCEL_COLORS.textPrimary,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
  },
  input: {
    minHeight: 46,
    borderRadius: PARCEL_RADIUS.md,
    backgroundColor: PARCEL_COLORS.surface,
    paddingHorizontal: 14,
    fontSize: 13.5,
    fontWeight: '600',
    color: PARCEL_COLORS.textPrimary,
    borderWidth: 1,
    borderColor: PARCEL_COLORS.border,
  },
  cta: {
    minHeight: 50,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.accentFab,
  },
  ctaText: {
    fontSize: 15,
    fontWeight: '800',
    color: PARCEL_COLORS.white,
  },
  rtoBtn: {
    minHeight: 46,
    borderRadius: PARCEL_RADIUS.pill,
    backgroundColor: PARCEL_COLORS.dangerSoft,
    alignItems: 'center',
    justifyContent: 'center',
  },
  rtoText: {
    fontSize: 13.5,
    fontWeight: '800',
    color: PARCEL_COLORS.danger,
  },
  okBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    backgroundColor: PARCEL_COLORS.successSoft,
    borderRadius: PARCEL_RADIUS.md,
    padding: 12,
  },
  okText: {
    fontSize: 13,
    color: PARCEL_COLORS.success,
    fontWeight: '700',
  },
  errBox: {
    backgroundColor: PARCEL_COLORS.dangerSoft,
    borderRadius: PARCEL_RADIUS.md,
    padding: 12,
  },
  errorText: {
    fontSize: 13,
    color: PARCEL_COLORS.danger,
    fontWeight: '600',
  },
  disabled: {
    opacity: 0.45,
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.98 }],
  },
});
