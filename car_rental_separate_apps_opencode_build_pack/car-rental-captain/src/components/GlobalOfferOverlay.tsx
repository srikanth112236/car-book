import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, usePathname } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, AppState, Modal, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../api/client';
import { useSession } from '../auth/SessionContext';
import { enqueueOfflineAction, isOfflineFailure } from '../lib/offlineQueue';
import { playAlert } from '../lib/alertEngine';
import { playRideSound } from '../lib/rideSounds';
import { speakVoiceEvent } from '../lib/voiceAlerts';
import { fonts } from '../theme/tokens';
import { RideOfferCard, type SharedRideOffer } from './offer/RideOfferCard';
import {
  claimOfferOverlay,
  getActiveOfferOverlay,
  releaseOfferOverlay,
  subscribeOfferOverlay,
} from './offer/offerModalLock';

export type RideOffer = SharedRideOffer;

/**
 * Global floating incoming ride offer deck.
 * Mounted once in root `_layout.tsx` so offers pop over ANY screen in the Captain app
 * using the shared 3D swipeable `<RideOfferCard />` with queue stack preview.
 */
export function GlobalOfferOverlay() {
  const { rider, ready } = useSession();
  const pathname = usePathname();
  const insets = useSafeAreaInsets();
  const qc = useQueryClient();
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [appActive, setAppActive] = useState(() => AppState.currentState === 'active');
  const [overlayOwner, setOverlayOwner] = useState(() => getActiveOfferOverlay());
  const alertedIdRef = useRef<string | null>(null);
  const acceptKeyByOfferRef = useRef<Map<string, string>>(new Map());

  const isAuthScreen = pathname?.startsWith('/(auth)') || pathname === '/';
  const isOfferOrActive = pathname === '/offer' || pathname === '/active-ride';
  const isOnline = rider?.availabilityStatus === 'online';
  const enabled = Boolean(ready && rider && isOnline && appActive && !isAuthScreen && !isOfferOrActive);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (nextState) => {
      setAppActive(nextState === 'active');
    });
    return () => sub.remove();
  }, []);

  useEffect(() => subscribeOfferOverlay(() => setOverlayOwner(getActiveOfferOverlay())), []);

  const { data: liveOffers = [], refetch } = useQuery({
    queryKey: ['captain-offers'],
    enabled,
    refetchInterval: enabled ? 2000 : false,
    queryFn: () => api<SharedRideOffer[]>('/rider/rides/offers'),
  });

  // Immediately check for waiting offers whenever the app returns to foreground.
  useEffect(() => {
    if (!enabled) return;
    void refetch();
  }, [appActive, enabled, refetch]);

  const offer = enabled ? (liveOffers[0] ?? null) : null;
  const hasOffer = Boolean(offer?.offerId);

  useEffect(() => {
    if (hasOffer) {
      claimOfferOverlay('ride');
    } else {
      releaseOfferOverlay('ride');
    }
    return () => releaseOfferOverlay('ride');
  }, [hasOffer]);

  useEffect(() => {
    if (!offer?.offerId) return;
    const t = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(t);
  }, [offer?.offerId]);

  useEffect(() => {
    if (!offer?.offerId || alertedIdRef.current === offer.offerId) return;
    alertedIdRef.current = offer.offerId;
    setErrorMsg(null);
    void playAlert('new_ride_offer', {
      amountPaise: offer.netEarningsPaise,
      area: offer.pickupAreaLabel || offer.pickupArea,
    });
    try {
      AccessibilityInfo.announceForAccessibility('New Kwiqdo ride request');
    } catch {
      /* ignore */
    }
  }, [offer?.netEarningsPaise, offer?.offerId, offer?.pickupArea, offer?.pickupAreaLabel]);

  const acceptMutation = useMutation({
    mutationFn: async (vars: { offer: SharedRideOffer; idempotencyKey: string }) => {
      try {
        const res = await api<{ rideId: string }>(
          `/rider/rides/offers/${vars.offer.offerId}/accept`,
          {
            method: 'POST',
            idempotencyKey: vars.idempotencyKey,
            body: {},
          },
        );
        return { ...res, queued: false as const, rideId: res.rideId || vars.offer.rideId };
      } catch (err) {
        if (await isOfflineFailure(err)) {
          await enqueueOfflineAction({
            kind: 'offer-accept',
            offerId: vars.offer.offerId,
            ...(vars.offer.rideId ? { rideId: vars.offer.rideId } : {}),
            body: {},
            idempotencyKey: vars.idempotencyKey,
          });
          return {
            queued: true as const,
            rideId: vars.offer.rideId,
            message: 'Saved offline. Will replay automatically when online.',
          };
        }
        throw err;
      }
    },
    onSuccess: (res) => {
      if (res.queued) {
        setErrorMsg(res.message);
        void refetch();
        return;
      }
      setErrorMsg(null);
      void playRideSound('accepted', { body: 'Heading to pickup location.' });
      void qc.invalidateQueries({ queryKey: ['captain-offers'] });
      void qc.invalidateQueries({ queryKey: ['captain-active-ride'] });
      router.replace({ pathname: '/active-ride', params: { rideId: res.rideId || '' } });
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      void refetch();
    },
  });

  const declineMutation = useMutation({
    mutationFn: (offerId: string) =>
      api(`/rider/rides/offers/${offerId}/decline`, {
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

  const handleAccept = useCallback(
    (item: SharedRideOffer) => {
      let idempotencyKey = acceptKeyByOfferRef.current.get(item.offerId);
      if (!idempotencyKey) {
        idempotencyKey = newIdempotencyKey();
        acceptKeyByOfferRef.current.set(item.offerId, idempotencyKey);
      }
      acceptMutation.mutate({ offer: item, idempotencyKey });
    },
    [acceptMutation],
  );

  const handleReject = useCallback(
    (item: SharedRideOffer) => {
      void playRideSound('offer_rejected', { silentNotification: true });
      declineMutation.mutate(item.offerId);
    },
    [declineMutation],
  );

  if (!offer || (overlayOwner !== null && overlayOwner !== 'ride')) return null;

  const remainingSec = offer.expiresAt
    ? Math.max(0, Math.floor((new Date(offer.expiresAt).getTime() - nowMs) / 1000))
    : 30;
  const visibleStack = liveOffers.slice(0, 3);

  return (
    <Modal visible transparent animationType="none" statusBarTranslucent>
      <Animated.View
        entering={FadeIn.duration(200)}
        style={[styles.backdrop, { paddingBottom: Math.max(insets.bottom, 16) }]}
      >
        <View style={styles.deckWrap}>
          {visibleStack.length > 1 ? (
            <View style={styles.bannerRow}>
              <Text style={styles.queueBanner}>
                {liveOffers.length} live requests waiting
              </Text>
            </View>
          ) : null}

          <View style={styles.stackBox}>
            {visibleStack
              .slice()
              .reverse()
              .map((item, revIdx) => {
                const stackIdx = visibleStack.length - 1 - revIdx;
                if (stackIdx > 0) {
                  return (
                    <View
                      key={item.offerId}
                      pointerEvents="none"
                      style={[
                        styles.ghostCard,
                        {
                          opacity: 1 - stackIdx * 0.25,
                          transform: [
                            { translateY: -stackIdx * 12 },
                            { scale: 1 - stackIdx * 0.05 },
                          ],
                        },
                      ]}
                    />
                  );
                }

                return (
                  <Animated.View
                    key={item.offerId}
                    entering={FadeInDown.springify().damping(18).stiffness(200)}
                  >
                    <RideOfferCard
                      offer={item}
                      queueIndex={0}
                      queueTotal={liveOffers.length}
                      remainingSec={remainingSec}
                      accepting={acceptMutation.isPending}
                      declining={declineMutation.isPending}
                      errorMsg={errorMsg}
                      onAccept={handleAccept}
                      onReject={handleReject}
                    />
                  </Animated.View>
                );
              })}
          </View>
        </View>
      </Animated.View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 16, 12, 0.72)',
    justifyContent: 'flex-end',
    paddingHorizontal: 14,
  },
  deckWrap: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    gap: 10,
  },
  bannerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 4,
  },
  queueBanner: {
    color: '#FCD34D',
    fontFamily: fonts.extrabold,
    fontSize: 12,
    letterSpacing: 0.6,
  },
  stackBox: { position: 'relative' },
  ghostCard: {
    position: 'absolute',
    top: -6,
    bottom: 6,
    left: 6,
    right: 6,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE6DF',
  },
});
