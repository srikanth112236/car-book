import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router, usePathname } from 'expo-router';
import { Check, MapPin, Package, Timer, X } from 'lucide-react-native';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  ActivityIndicator,
  AppState,
  Modal,
  Pressable,
  StyleSheet,
  Text,
  Vibration,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../wheelhouse-shared';
import { api, newIdempotencyKey } from '../api/client';
import { useSession } from '../auth/SessionContext';
import { playAlert } from '../lib/alertEngine';
import { playRideSound } from '../lib/rideSounds';
import { PARCEL_ASSETS } from './parcel/parcelTheme';
import {
  claimOfferOverlay,
  getActiveOfferOverlay,
  releaseOfferOverlay,
  subscribeOfferOverlay,
} from './offer/offerModalLock';
import { fonts, radii } from '../theme/tokens';

type ParcelOffer = {
  id?: string;
  offerId?: string;
  jobId?: string;
  expiresAt?: string;
  payoutPaise?: number;
  netEarningsPaise?: number;
  codAmountPaise?: number;
  distanceKm?: number;
  roadKm?: number;
  packageSize?: string;
  weightKg?: number;
  pickupAddress?: string;
  dropAddress?: string;
  pickup?: { addressLabel?: string; address?: string };
  drop?: { addressLabel?: string; address?: string };
};

function normalizeOffers(raw: unknown): ParcelOffer[] {
  if (Array.isArray(raw)) return raw as ParcelOffer[];
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (Array.isArray(obj.offers)) return obj.offers as ParcelOffer[];
    if (Array.isArray(obj.items)) return obj.items as ParcelOffer[];
    if (Array.isArray(obj.rows)) return obj.rows as ParcelOffer[];
  }
  return [];
}

/**
 * Global incoming parcel/delivery offer overlay for Captain.
 * Polls GET /rider/offers and lets captain one-tap accept -> /delivery-job or decline.
 */
export function GlobalParcelOfferOverlay() {
  const { rider, ready } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [overlayOwner, setOverlayOwner] = useState(() => getActiveOfferOverlay());
  const alertedIdRef = useRef<string | null>(null);

  const isAuthScreen = pathname?.startsWith('/(auth)') || pathname === '/';
  const isBusyScreen =
    pathname === '/offer' || pathname === '/active-ride' || pathname === '/delivery-job';
  const isOnline = rider?.availabilityStatus === 'online';
  const enabled = Boolean(ready && rider && isOnline && appActive && !isAuthScreen && !isBusyScreen);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => subscribeOfferOverlay(() => setOverlayOwner(getActiveOfferOverlay())), []);

  const { data: offers = [], refetch } = useQuery({
    queryKey: ['captain-parcel-offers'],
    enabled,
    refetchInterval: enabled ? 2500 : false,
    queryFn: async () => {
      const raw = await api<unknown>('/rider/offers');
      return normalizeOffers(raw);
    },
  });

  const offer = enabled ? (offers[0] ?? null) : null;
  const offerId = String(offer?.offerId || offer?.id || '');

  useEffect(() => {
    if (offerId) {
      claimOfferOverlay('parcel');
    } else {
      releaseOfferOverlay('parcel');
    }
    return () => releaseOfferOverlay('parcel');
  }, [offerId]);

  useEffect(() => {
    if (!offerId) return;
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, [offerId]);

  useEffect(() => {
    if (!offerId || alertedIdRef.current === offerId) return;
    alertedIdRef.current = offerId;
    setErrorMsg(null);
    void playAlert('new_parcel_offer', {
      amountPaise: Number(offer?.netEarningsPaise ?? offer?.payoutPaise ?? 0) || undefined,
    });
    try {
      AccessibilityInfo.announceForAccessibility('New parcel delivery request');
    } catch {
      /* ignore */
    }
  }, [offer?.netEarningsPaise, offer?.payoutPaise, offerId]);

  const acceptMutation = useMutation({
    mutationFn: (id: string) =>
      api<{ jobId?: string }>(`/rider/offers/${encodeURIComponent(id)}/accept`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: () => {
      setErrorMsg(null);
      void playRideSound('accepted', { body: 'Parcel job accepted. Head to pickup.' });
      void qc.invalidateQueries({ queryKey: ['captain-parcel-offers'] });
      void qc.invalidateQueries({ queryKey: ['captain-active-delivery'] });
      router.replace('/delivery-job');
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      void refetch();
    },
  });

  const declineMutation = useMutation({
    mutationFn: (id: string) =>
      api(`/rider/offers/${encodeURIComponent(id)}/decline`, {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {},
      }),
    onSuccess: () => {
      setErrorMsg(null);
      void refetch();
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      void refetch();
    },
  });

  if (!offer || !offerId || (overlayOwner !== null && overlayOwner !== 'parcel')) return null;

  const remainingSec = offer.expiresAt
    ? Math.max(0, Math.floor((new Date(offer.expiresAt).getTime() - nowMs) / 1000))
    : 30;
  const expired = Boolean(offer.expiresAt && remainingSec <= 0);
  const timerRatio = Math.max(0, Math.min(1, remainingSec / 30));
  const payout = Number(offer.netEarningsPaise ?? offer.payoutPaise ?? 0);
  const hasCod = typeof offer.codAmountPaise === 'number' && offer.codAmountPaise > 0;
  const pickupLabel =
    offer.pickupAddress || offer.pickup?.addressLabel || offer.pickup?.address || 'Pickup location';
  const dropLabel =
    offer.dropAddress || offer.drop?.addressLabel || offer.drop?.address || 'Drop location';
  const km = offer.roadKm ?? offer.distanceKm;

  return (
    <Modal visible transparent animationType="slide" statusBarTranslucent>
      <View style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: Math.max(insets.bottom, 16) + 8 }]}>
          <View style={styles.timerTrack}>
            <View style={[styles.timerFill, { width: `${Math.round(timerRatio * 100)}%` }]} />
          </View>

          <View style={styles.topRow}>
            <View style={styles.badge}>
              <Package color="#FFFFFF" size={14} strokeWidth={2.4} />
              <Text style={styles.badgeText}>PARCEL DELIVERY</Text>
            </View>
            <View style={styles.timerPill}>
              <Timer color="#9A3412" size={13} strokeWidth={2.4} />
              <Text style={styles.timerText}>{remainingSec}s</Text>
            </View>
          </View>

          <View style={styles.heroRow}>
            <Image
              source={PARCEL_ASSETS.boxStack}
              style={styles.parcelHeroImg}
              contentFit="contain"
            />
            <View style={styles.payoutRow}>
              <Text style={styles.payoutValue}>
                {payout > 0 ? formatInrPaise(payout) : 'Payout on confirm'}
              </Text>
              <Text style={styles.parcelHint}>Box proof photo + pickup & drop OTP</Text>
              <View style={styles.tagRow}>
                {offer.packageSize ? (
                  <Text style={styles.tag}>{String(offer.packageSize).toUpperCase()}</Text>
                ) : null}
                {typeof offer.weightKg === 'number' ? (
                  <Text style={styles.tag}>{offer.weightKg} kg</Text>
                ) : null}
                {typeof km === 'number' ? <Text style={styles.tag}>{km.toFixed(1)} km</Text> : null}
                {hasCod ? (
                  <Text style={[styles.tag, styles.codTag]}>
                    COD {formatInrPaise(offer.codAmountPaise ?? 0)}
                  </Text>
                ) : null}
              </View>
            </View>
          </View>

          <View style={styles.routeBox}>
            <View style={styles.routeRow}>
              <MapPin color="#0F172A" size={16} strokeWidth={2.4} />
              <Text style={styles.routeText} numberOfLines={2}>
                Pickup: {pickupLabel}
              </Text>
            </View>
            <View style={styles.routeRow}>
              <MapPin color="#EA580C" size={16} strokeWidth={2.4} />
              <Text style={styles.routeText} numberOfLines={2}>
                Drop: {dropLabel}
              </Text>
            </View>
          </View>

          {errorMsg ? <Text style={styles.errorText}>{errorMsg}</Text> : null}

          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              disabled={declineMutation.isPending || acceptMutation.isPending}
              onPress={() => declineMutation.mutate(offerId)}
              style={styles.declineBtn}
            >
              <X color="#1E293B" size={18} strokeWidth={2.6} />
              <Text style={styles.declineText}>Decline</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              disabled={expired || acceptMutation.isPending || declineMutation.isPending}
              onPress={() => acceptMutation.mutate(offerId)}
              style={[styles.acceptBtn, expired && styles.acceptDisabled]}
            >
              {acceptMutation.isPending ? (
                <ActivityIndicator color="#FFFFFF" size="small" />
              ) : (
                <>
                  <Check color="#FFFFFF" size={18} strokeWidth={2.8} />
                  <Text style={styles.acceptText}>{expired ? 'Expired' : 'Accept Parcel'}</Text>
                </>
              )}
            </Pressable>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(15, 23, 42, 0.48)',
  },
  sheet: {
    backgroundColor: '#FFFFFF',
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    paddingHorizontal: 16,
    paddingTop: 12,
    gap: 12,
  },
  timerTrack: {
    height: 5,
    borderRadius: 3,
    backgroundColor: '#FFEDD5',
    overflow: 'hidden',
  },
  timerFill: {
    height: '100%',
    backgroundColor: '#EA580C',
  },
  topRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  badge: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: '#111827',
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: radii.full,
  },
  badgeText: {
    fontFamily: fonts.extrabold,
    fontSize: 10.5,
    color: '#FFFFFF',
    letterSpacing: 0.6,
  },
  timerPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    backgroundColor: '#FFF7ED',
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: '#FDBA74',
  },
  timerText: {
    fontFamily: fonts.extrabold,
    fontSize: 12,
    color: '#9A3412',
    fontVariant: ['tabular-nums'],
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  parcelHeroImg: {
    width: 70,
    height: 70,
    borderRadius: radii.lg,
    backgroundColor: '#FFF7ED',
    borderWidth: 1,
    borderColor: '#FED7AA',
  },
  payoutRow: {
    flex: 1,
    gap: 4,
  },
  parcelHint: {
    fontFamily: fonts.semibold,
    fontSize: 11.5,
    color: '#9A3412',
  },
  payoutValue: {
    fontFamily: fonts.extrabold,
    fontSize: 26,
    color: '#0F172A',
  },
  tagRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  tag: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: '#334155',
    backgroundColor: '#F1F5F9',
    paddingHorizontal: 8,
    paddingVertical: 3,
    borderRadius: 6,
  },
  codTag: {
    color: '#9A3412',
    backgroundColor: '#FFEDD5',
  },
  routeBox: {
    backgroundColor: '#F8FAFC',
    borderRadius: radii.lg,
    padding: 12,
    gap: 8,
    borderWidth: 1,
    borderColor: '#E2E8F0',
  },
  routeRow: {
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 8,
  },
  routeText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13.5,
    color: '#0F172A',
  },
  errorText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: '#B91C1C',
  },
  actions: {
    flexDirection: 'row',
    gap: 10,
    marginTop: 2,
  },
  declineBtn: {
    flex: 1,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: '#F1F5F9',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
  },
  declineText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: '#1E293B',
  },
  acceptBtn: {
    flex: 2,
    height: 48,
    borderRadius: radii.lg,
    backgroundColor: '#EA580C',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 8,
  },
  acceptDisabled: {
    backgroundColor: '#94A3B8',
  },
  acceptText: {
    fontFamily: fonts.extrabold,
    fontSize: 15,
    color: '#FFFFFF',
  },
});
