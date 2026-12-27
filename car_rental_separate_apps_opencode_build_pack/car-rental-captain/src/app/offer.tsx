import { useMutation, useQuery } from '@tanstack/react-query';
import * as Haptics from 'expo-haptics';
import { router } from 'expo-router';
import { ChevronLeft } from 'lucide-react-native';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated, {
  FadeInDown,
  FadeOut,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
  Easing,
} from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { api, newIdempotencyKey } from '../api/client';
import { RadarScanner } from '../components/offer/RadarScanner';
import { RideOfferCard, type SharedRideOffer } from '../components/offer/RideOfferCard';
import { enqueueOfflineAction, isOfflineFailure } from '../lib/offlineQueue';
import { playAlert } from '../lib/alertEngine';
import { playRideSound } from '../lib/rideSounds';
import { speakVoiceEvent } from '../lib/voiceAlerts';
import { fonts, radii, spacing } from '../theme/tokens';

export default function CaptainOfferScreen() {
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const alertedOfferIdRef = useRef<string | null>(null);
  const acceptKeyByOfferRef = useRef<Map<string, string>>(new Map());

  const beacon = useSharedValue(1);
  useEffect(() => {
    beacon.value = withRepeat(
      withSequence(
        withTiming(1.25, { duration: 700, easing: Easing.inOut(Easing.ease) }),
        withTiming(1, { duration: 700, easing: Easing.inOut(Easing.ease) }),
      ),
      -1,
      true,
    );
  }, [beacon]);
  const beaconStyle = useAnimatedStyle(() => ({
    transform: [{ scale: beacon.value }],
  }));

  const { data: liveOffers = [], isError: offersError, error: offersErr, refetch } = useQuery({
    queryKey: ['captain-offers'],
    refetchInterval: 3000,
    queryFn: () => api<SharedRideOffer[]>('/rider/rides/offers'),
  });

  const frontOffer = liveOffers[0] ?? null;

  useEffect(() => {
    if (!frontOffer?.offerId || alertedOfferIdRef.current === frontOffer.offerId) return;
    alertedOfferIdRef.current = frontOffer.offerId;
    setErrorMsg(null);
    void playRideSound('offer_received', {
      title: 'New Ride Request',
      body: frontOffer.pickupAreaLabel || 'Incoming trip request',
    });
    try {
      AccessibilityInfo.announceForAccessibility('New Kwiqdo ride offer received');
    } catch {
      /* a11y unavailable */
    }
    void speakVoiceEvent(
      { kind: 'offer', netPaise: frontOffer.netEarningsPaise },
      { dedupeKey: `offer:${frontOffer.offerId}` },
    );
  }, [frontOffer?.netEarningsPaise, frontOffer?.offerId, frontOffer?.pickupAreaLabel]);

  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 500);
    return () => clearInterval(id);
  }, []);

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
            message: 'Saved offline. Will replay automatically when connection returns.',
          };
        }
        throw err;
      }
    },
    onSuccess: (res, vars) => {
      if (res.queued) {
        setErrorMsg(res.message);
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Warning).catch(() => {});
        void refetch();
        return;
      }
      setErrorMsg(null);
      void playAlert('offer_accepted', {
        area: vars.offer.pickupAreaLabel || vars.offer.pickupArea,
      });
      router.replace({ pathname: '/active-ride', params: { rideId: res.rideId || '' } });
    },
    onError: (err: Error) => {
      setErrorMsg(err.message);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Error).catch(() => {});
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
    (offer: SharedRideOffer) => {
      let idempotencyKey = acceptKeyByOfferRef.current.get(offer.offerId);
      if (!idempotencyKey) {
        idempotencyKey = newIdempotencyKey();
        acceptKeyByOfferRef.current.set(offer.offerId, idempotencyKey);
      }
      acceptMutation.mutate({ offer, idempotencyKey });
    },
    [acceptMutation],
  );

  const handleReject = useCallback(
    (offer: SharedRideOffer) => {
      void playRideSound('offer_rejected', {
        silentNotification: true,
      });
      declineMutation.mutate(offer.offerId);
    },
    [declineMutation],
  );

  const remainingSec = frontOffer?.expiresAt
    ? Math.max(0, Math.floor((new Date(frontOffer.expiresAt).getTime() - nowMs) / 1000))
    : 30;

  // Render up to 3 stacked cards (back-to-front so front card sits on top)
  const visibleStack = liveOffers.slice(0, 3);

  return (
    <SafeAreaView style={styles.container}>
      {/* Top Cockpit Bar */}
      <View style={styles.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back"
          onPress={() => (router.canGoBack() ? router.back() : router.replace('/(tabs)/home'))}
          style={({ pressed }) => [styles.backBtn, pressed && styles.pressed]}
        >
          <ChevronLeft color="#FFFFFF" size={22} strokeWidth={2.4} />
        </Pressable>

        <View style={styles.liveChip}>
          <Animated.View style={[styles.liveDot, beaconStyle]} />
          <Text style={styles.liveChipText} numberOfLines={1}>
            {liveOffers.length > 0 ? `${liveOffers.length} INCOMING` : 'RADAR ACTIVE'}
          </Text>
        </View>

        <View style={styles.spacer} />
      </View>

      {/* Main Stage: Error Retry OR Sonar Radar OR 3D Stacked Offer Cards */}
      {!frontOffer && offersError ? (
        <View style={styles.radarStage}>
          <View style={styles.errorCard} accessibilityRole="alert">
            <Text style={styles.errorTitle}>Could not load ride requests</Text>
            <Text style={styles.errorSub}>
              {offersErr instanceof Error ? offersErr.message : 'Check your connection and retry.'}
            </Text>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Retry loading ride offers"
              onPress={() => void refetch()}
              style={({ pressed }) => [styles.retryBtn, pressed && styles.pressed]}
            >
              <Text style={styles.retryBtnText}>Retry</Text>
            </Pressable>
          </View>
        </View>
      ) : !frontOffer ? (
        <View style={styles.radarStage}>
          <RadarScanner active onRefresh={() => void refetch()} />
        </View>
      ) : (
        <View style={styles.deckStage}>
          <View style={styles.deckInner}>
            {visibleStack
              .slice()
              .reverse()
              .map((item, revIdx) => {
                const stackIdx = visibleStack.length - 1 - revIdx;
                const isFront = stackIdx === 0;
                const scale = 1 - stackIdx * 0.055;
                const offsetY = stackIdx * 16;
                const opacity = 1 - stackIdx * 0.24;

                if (!isFront) {
                  return (
                    <View
                      key={item.offerId}
                      pointerEvents="none"
                      style={[
                        styles.ghostCard,
                        {
                          opacity,
                          transform: [{ translateY: offsetY }, { scale }],
                        },
                      ]}
                    />
                  );
                }

                return (
                  <Animated.View
                    key={item.offerId}
                    entering={FadeInDown.springify().damping(18).stiffness(190)}
                    exiting={FadeOut.duration(140)}
                    style={styles.frontCardWrap}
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

          {liveOffers.length > 1 ? (
            <Text style={styles.queueFooter}>
              {liveOffers.length - 1} more request{liveOffers.length - 1 === 1 ? '' : 's'} queued behind this card
            </Text>
          ) : null}
        </View>
      )}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#071A14' },
  topBar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 8,
    paddingBottom: 12,
    gap: 10,
  },
  backBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255, 255, 255, 0.1)',
    borderWidth: 1,
    borderColor: 'rgba(255, 255, 255, 0.16)',
    alignItems: 'center',
    justifyContent: 'center',
  },
  liveChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingHorizontal: 14,
    minHeight: 38,
    borderRadius: radii.full,
    backgroundColor: 'rgba(16, 185, 129, 0.16)',
    borderWidth: 1,
    borderColor: 'rgba(110, 231, 183, 0.34)',
  },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: '#34D399' },
  liveChipText: {
    color: '#A7F3D0',
    fontFamily: fonts.extrabold,
    fontSize: 11.5,
    letterSpacing: 0.8,
  },
  spacer: { width: 44 },
  radarStage: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    paddingBottom: 28,
  },
  deckStage: {
    flex: 1,
    justifyContent: 'center',
    paddingHorizontal: spacing.pageMargin,
    paddingBottom: 28,
    gap: 24,
  },
  deckInner: {
    width: '100%',
    maxWidth: 460,
    alignSelf: 'center',
    position: 'relative',
    justifyContent: 'center',
  },
  frontCardWrap: { zIndex: 10 },
  ghostCard: {
    position: 'absolute',
    top: 12,
    bottom: -12,
    left: 6,
    right: 6,
    borderRadius: 24,
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#DDE6DF',
  },
  queueFooter: {
    textAlign: 'center',
    color: 'rgba(167, 243, 208, 0.78)',
    fontFamily: fonts.semibold,
    fontSize: 12.5,
  },
  errorCard: {
    width: '100%',
    maxWidth: 380,
    marginHorizontal: spacing.pageMargin,
    backgroundColor: '#FFFFFF',
    borderRadius: 20,
    padding: 20,
    gap: 10,
    alignItems: 'center',
  },
  errorTitle: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    color: '#071A14',
    textAlign: 'center',
  },
  errorSub: {
    fontFamily: fonts.medium,
    fontSize: 13.5,
    color: '#475569',
    textAlign: 'center',
  },
  retryBtn: {
    minHeight: 48,
    minWidth: 140,
    borderRadius: radii.full,
    backgroundColor: '#04A353',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: 24,
    marginTop: 4,
  },
  retryBtnText: {
    fontFamily: fonts.extrabold,
    fontSize: 14.5,
    color: '#FFFFFF',
  },
  pressed: { opacity: 0.82, transform: [{ scale: 0.96 }] },
});
