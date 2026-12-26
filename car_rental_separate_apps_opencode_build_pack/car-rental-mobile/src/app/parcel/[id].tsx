import { useQuery } from '@tanstack/react-query';
import * as Clipboard from 'expo-clipboard';
import { Image } from 'expo-image';
import { router, useLocalSearchParams } from 'expo-router';
import {
  ArrowDown,
  Copy,
  MapPin,
  MessageCircle,
  Navigation,
  Phone,
  Send,
  Share2,
  X,
} from 'lucide-react-native';
import { useState } from 'react';
import {
  ActivityIndicator,
  Linking,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import Animated, { FadeInUp } from 'react-native-reanimated';
import { SafeAreaView } from 'react-native-safe-area-context';
import { formatInrPaise } from '../../../../wheelhouse-shared';
import { api } from '../../api/client';
import { useI18n } from '../../lib/i18n';
import {
  PARCEL_ASSETS,
  PARCEL_COLORS,
  PARCEL_RADIUS,
  PARCEL_SHADOWS,
} from '../../components/parcel/parcelTheme';

type ParcelDetail = {
  jobId?: string;
  id?: string;
  status: string;
  totalPaise?: number;
  receiverName?: string;
  receiverPhone?: string;
  pickupAddress?: string;
  dropAddress?: string;
  captainName?: string;
  captainPhone?: string;
  riderName?: string;
  riderPhone?: string;
  trackingUrl?: string;
  trackingToken?: string;
  pickupProofUrl?: string;
  dropProofUrl?: string;
  proofMedia?: { stage?: string; url?: string }[];
};

function shortTag(raw?: string): string {
  const clean = (raw || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
  if (!clean) return '#PARCEL';
  return `#${clean.length > 9 ? clean.slice(-9) : clean}`;
}

export default function ParcelDetailScreen() {
  const { t } = useI18n();
  const { id } = useLocalSearchParams<{ id: string }>();
  const [copied, setCopied] = useState(false);
  const [proofOpen, setProofOpen] = useState(false);

  const { data: parcel, isLoading, error } = useQuery({
    queryKey: ['portal-delivery-detail', id],
    enabled: Boolean(id),
    refetchInterval: (query) => {
      const s = String(query.state.data?.status || '').toLowerCase();
      if (s === 'delivered' || s === 'cancelled' || s === 'rto_completed' || s === 'failed') {
        return false;
      }
      return 3000;
    },
    queryFn: () => api<ParcelDetail>(`/portal/marketplace/delivery/bookings/${id}`),
  });

  const trackingLink =
    parcel?.trackingUrl ||
    (parcel?.trackingToken ? `https://wheelhouse.in/track/${parcel.trackingToken}` : null);

  const pickupProof =
    parcel?.pickupProofUrl || parcel?.proofMedia?.find((m) => m.stage === 'pickup')?.url;
  const dropProof =
    parcel?.dropProofUrl ||
    parcel?.proofMedia?.find((m) => m.stage === 'drop' || m.stage === 'delivery')?.url;

  const captainName = parcel?.captainName || parcel?.riderName || 'Assigned Pilot';
  const captainPhone = parcel?.captainPhone || parcel?.riderPhone || '';
  const rawStatus = String(parcel?.status || '').toLowerCase();
  const isFindingCaptain = rawStatus === 'booked' || rawStatus === 'searching_rider' || rawStatus === 'searching';
  const statusLabel = isFindingCaptain
    ? 'Finding Pilot'
    : parcel
      ? parcel.status.replace(/_/g, ' ')
      : 'Loading';

  const shareLink = async () => {
    if (!trackingLink) return;
    await Share.share({
      message: `Track your parcel live: ${trackingLink}`,
      url: trackingLink,
    });
  };

  const copyLink = async () => {
    if (!trackingLink) return;
    await Clipboard.setStringAsync(trackingLink);
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleCall = () => {
    if (captainPhone) {
      void Linking.openURL(`tel:${captainPhone}`);
    }
  };

  const handleChat = () => {
    if (trackingLink) {
      void shareLink();
    } else {
      setProofOpen(true);
    }
  };

  return (
    <SafeAreaView style={styles.container} edges={['top', 'bottom']}>
      {/* Obsidian Top Backdrop */}
      <View style={styles.darkTop} />

      {/* Curved Map Sheet */}
      <View style={styles.mapSheet}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Close tracking"
          onPress={() => router.back()}
          style={({ pressed }) => [styles.notchClose, pressed && styles.pressed]}
        >
          <X color={PARCEL_COLORS.white} size={18} strokeWidth={2.6} />
        </Pressable>

        {/* Styled Route Map Canvas (cross-platform web/iOS/Android safe) */}
        <View style={styles.mapCanvas}>
          {/* Subtle road grid */}
          <View style={[styles.road, { top: '26%', left: 0, right: 0, height: 14, transform: [{ rotate: '-6deg' }] }]} />
          <View style={[styles.road, { top: '52%', left: 0, right: 0, height: 10, transform: [{ rotate: '4deg' }] }]} />
          <View style={[styles.road, { top: 0, bottom: 0, left: '28%', width: 12, transform: [{ rotate: '5deg' }] }]} />
          <View style={[styles.road, { top: 0, bottom: 0, right: '24%', width: 10, transform: [{ rotate: '-4deg' }] }]} />

          {/* Dashed Orange Route Path */}
          <View style={styles.routePathWrap}>
            <View style={styles.originMarker}>
              <Navigation color={PARCEL_COLORS.white} size={12} strokeWidth={2.6} />
            </View>
            <View style={styles.dashVert} />
            <View style={styles.dashCorner} />
            <View style={styles.dashHoriz} />
            <View style={styles.dropMarker}>
              <MapPin color={PARCEL_COLORS.white} size={12} strokeWidth={2.5} />
            </View>
          </View>

          {isLoading ? (
            <View style={styles.loadingPill}>
              <ActivityIndicator color={PARCEL_COLORS.accent} size="small" />
              <Text style={styles.loadingText}>Syncing live status...</Text>
            </View>
          ) : null}

          {error ? (
            <View style={styles.errorBanner}>
              <Text style={styles.errorText}>{(error as Error).message}</Text>
            </View>
          ) : null}

          {/* Quick Share / Proof pills on map */}
          {parcel ? (
            <View style={styles.mapTopActions}>
              {trackingLink ? (
                <>
                  <Pressable onPress={copyLink} style={styles.mapActionChip}>
                    <Copy color={PARCEL_COLORS.textPrimary} size={14} strokeWidth={2.2} />
                    <Text style={styles.mapActionText}>{copied ? t('copiedLabel') : t('copyLabel')}</Text>
                  </Pressable>
                  <Pressable onPress={shareLink} style={styles.mapActionChip}>
                    <Share2 color={PARCEL_COLORS.textPrimary} size={14} strokeWidth={2.2} />
                    <Text style={styles.mapActionText}>{t('share')}</Text>
                  </Pressable>
                </>
              ) : null}
              <Pressable onPress={() => setProofOpen(true)} style={styles.mapActionChip}>
                <Text style={styles.mapActionText}>{t('proofLabel')}</Text>
              </Pressable>
            </View>
          ) : null}
        </View>

        {/* Floating Parcel Status Card */}
        <Animated.View entering={FadeInUp.duration(300)} style={styles.floatingCard}>
          <View style={styles.cardTopRow}>
            <View style={styles.cardTextCol}>
              <View style={styles.idRow}>
                <Text style={styles.idText}>{shortTag(parcel?.jobId || id)}</Text>
                <View style={styles.statusPill}>
                  <Text style={styles.statusPillText}>{statusLabel}</Text>
                </View>
              </View>
              <Text style={styles.receiverText} numberOfLines={1}>
                {parcel?.receiverName || 'Recipient'}
                {typeof parcel?.totalPaise === 'number'
                  ? ` · ${formatInrPaise(parcel.totalPaise)}`
                  : ''}
              </Text>
            </View>
            <Image
              source={PARCEL_ASSETS.boxStack}
              style={styles.boxThumb}
              contentFit="contain"
              transition={180}
            />
          </View>

          {isFindingCaptain ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                backgroundColor: '#FFF7ED',
                borderWidth: 1,
                borderColor: '#FDBA74',
                borderRadius: 12,
                paddingHorizontal: 12,
                paddingVertical: 10,
                marginTop: 10,
              }}
            >
              <ActivityIndicator color={PARCEL_COLORS.accent} size="small" />
              <View style={{ flex: 1 }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#9A3412' }}>
                  Finding a nearby pilot…
                </Text>
                <Text style={{ fontSize: 11.5, color: '#C2410C', marginTop: 1 }}>
                  Parcel offer sent live. Screen updates automatically on accept.
                </Text>
              </View>
            </View>
          ) : null}

          <View style={styles.routeSummary}>
            <View style={styles.endpoint}>
              <View style={styles.endpointIconDark}>
                <Send color={PARCEL_COLORS.white} size={12} strokeWidth={2.4} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={styles.endpointLabel}>Sender</Text>
                <Text style={styles.endpointValue} numberOfLines={1}>
                  {parcel?.pickupAddress ? parcel.pickupAddress.split(',')[0] : 'Pickup point'}
                </Text>
              </View>
            </View>

            <View style={styles.endpoint}>
              <View style={{ flex: 1, alignItems: 'flex-end' }}>
                <Text style={styles.endpointLabel}>Receiver</Text>
                <Text style={styles.endpointValue} numberOfLines={1}>
                  {parcel?.dropAddress ? parcel.dropAddress.split(',')[0] : parcel?.receiverName || 'Drop point'}
                </Text>
              </View>
              <View style={styles.endpointIconDark}>
                <ArrowDown color={PARCEL_COLORS.white} size={12} strokeWidth={2.5} />
              </View>
            </View>
          </View>
        </Animated.View>
      </View>

      {/* Bottom Obsidian Captain Bar */}
      <View style={styles.captainBar}>
        <View style={styles.captainAvatar}>
          <Text style={styles.captainAvatarText}>
            {captainName.slice(0, 1).toUpperCase()}
          </Text>
        </View>
        <View style={{ flex: 1 }}>
          <Text style={styles.captainName} numberOfLines={1}>
            {captainName}
          </Text>
          <Text style={styles.captainRole}>Delivery Pilot</Text>
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Call pilot"
          onPress={handleCall}
          style={({ pressed }) => [styles.callBtn, pressed && styles.pressed]}
        >
          <Phone color={PARCEL_COLORS.obsidian} size={19} strokeWidth={2.2} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Chat or share tracking"
          onPress={handleChat}
          style={({ pressed }) => [styles.chatBtn, pressed && styles.pressed]}
        >
          <MessageCircle color={PARCEL_COLORS.white} size={19} strokeWidth={2.2} />
        </Pressable>
      </View>

      {/* Proof Photos Modal */}
      <Modal
        visible={proofOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setProofOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <View style={styles.modalSheet}>
            <View style={styles.modalHeader}>
              <Text style={styles.modalTitle}>Proof of Handover</Text>
              <Pressable onPress={() => setProofOpen(false)} style={styles.modalClose}>
                <X color={PARCEL_COLORS.textPrimary} size={18} strokeWidth={2.4} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.modalScroll}>
              {pickupProof ? (
                <View style={styles.proofBlock}>
                  <Text style={styles.proofLabel}>Pickup Proof</Text>
                  <Image source={{ uri: pickupProof }} style={styles.proofImg} contentFit="cover" />
                </View>
              ) : (
                <Text style={styles.proofHint}>Pickup proof photo will appear after collection.</Text>
              )}
              {dropProof ? (
                <View style={styles.proofBlock}>
                  <Text style={styles.proofLabel}>Delivery Proof</Text>
                  <Image source={{ uri: dropProof }} style={styles.proofImg} contentFit="cover" />
                </View>
              ) : (
                <Text style={styles.proofHint}>Delivery proof photo will appear after handover.</Text>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: {
    flex: 1,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  darkTop: {
    height: 26,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  mapSheet: {
    flex: 1,
    backgroundColor: '#F3EFE9',
    borderTopLeftRadius: PARCEL_RADIUS.heroBottom,
    borderTopRightRadius: PARCEL_RADIUS.heroBottom,
    borderBottomLeftRadius: PARCEL_RADIUS.heroBottom,
    borderBottomRightRadius: PARCEL_RADIUS.heroBottom,
    overflow: 'visible',
    position: 'relative',
  },
  notchClose: {
    alignSelf: 'center',
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
    marginTop: -22,
    zIndex: 10,
    borderWidth: 4,
    borderColor: '#F3EFE9',
    ...PARCEL_SHADOWS.floating,
  },
  mapCanvas: {
    flex: 1,
    overflow: 'hidden',
    position: 'relative',
    marginTop: -22,
    borderTopLeftRadius: PARCEL_RADIUS.heroBottom,
    borderTopRightRadius: PARCEL_RADIUS.heroBottom,
  },
  road: {
    position: 'absolute',
    backgroundColor: 'rgba(255,255,255,0.78)',
  },
  routePathWrap: {
    position: 'absolute',
    top: '28%',
    left: '22%',
    right: '20%',
    height: 180,
    justifyContent: 'space-between',
  },
  originMarker: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.card,
  },
  dashVert: {
    width: 0,
    flex: 1,
    marginLeft: 13,
    borderLeftWidth: 2.5,
    borderStyle: 'dashed',
    borderColor: PARCEL_COLORS.accent,
  },
  dashCorner: {
    height: 0,
    width: '65%',
    marginLeft: 13,
    borderTopWidth: 2.5,
    borderStyle: 'dashed',
    borderColor: PARCEL_COLORS.accent,
  },
  dashHoriz: {
    height: 28,
    marginLeft: '65%',
    borderLeftWidth: 2.5,
    borderStyle: 'dashed',
    borderColor: PARCEL_COLORS.accent,
  },
  dropMarker: {
    alignSelf: 'flex-end',
    marginRight: '24%',
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: PARCEL_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
    ...PARCEL_SHADOWS.accentFab,
  },
  mapTopActions: {
    position: 'absolute',
    top: 38,
    right: 14,
    flexDirection: 'row',
    gap: 6,
  },
  mapActionChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: PARCEL_COLORS.white,
    paddingHorizontal: 11,
    paddingVertical: 7,
    borderRadius: PARCEL_RADIUS.pill,
    ...PARCEL_SHADOWS.card,
  },
  mapActionText: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '700',
  },
  loadingPill: {
    position: 'absolute',
    top: 40,
    left: 14,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 7,
    backgroundColor: PARCEL_COLORS.white,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: PARCEL_RADIUS.pill,
    ...PARCEL_SHADOWS.card,
  },
  loadingText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '700',
  },
  errorBanner: {
    position: 'absolute',
    top: 84,
    left: 14,
    right: 14,
    backgroundColor: PARCEL_COLORS.dangerSoft,
    borderRadius: PARCEL_RADIUS.sm,
    padding: 10,
  },
  errorText: {
    color: PARCEL_COLORS.danger,
    fontSize: 12,
    fontWeight: '600',
  },
  floatingCard: {
    backgroundColor: PARCEL_COLORS.white,
    borderRadius: PARCEL_RADIUS.xl,
    padding: 16,
    marginHorizontal: 12,
    marginBottom: 12,
    gap: 14,
    ...PARCEL_SHADOWS.floating,
  },
  cardTopRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  cardTextCol: {
    flex: 1,
    gap: 4,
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
    backgroundColor: PARCEL_COLORS.surface,
    paddingHorizontal: 9,
    paddingVertical: 3,
    borderRadius: PARCEL_RADIUS.pill,
  },
  statusPillText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 10.5,
    fontWeight: '700',
    textTransform: 'capitalize',
  },
  receiverText: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13,
    fontWeight: '600',
  },
  boxThumb: {
    width: 56,
    height: 56,
  },
  routeSummary: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    gap: 12,
  },
  endpoint: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  endpointIconDark: {
    width: 28,
    height: 28,
    borderRadius: 14,
    backgroundColor: PARCEL_COLORS.obsidian,
    alignItems: 'center',
    justifyContent: 'center',
  },
  endpointLabel: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 12,
    fontWeight: '800',
  },
  endpointValue: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 11.5,
    fontWeight: '600',
  },
  captainBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    paddingHorizontal: 18,
    paddingVertical: 14,
    backgroundColor: PARCEL_COLORS.obsidian,
  },
  captainAvatar: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  captainAvatarText: {
    color: PARCEL_COLORS.white,
    fontSize: 17,
    fontWeight: '900',
  },
  captainName: {
    color: PARCEL_COLORS.white,
    fontSize: 15,
    fontWeight: '800',
  },
  captainRole: {
    color: PARCEL_COLORS.textOnDarkMuted,
    fontSize: 11.5,
    fontWeight: '600',
  },
  callBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.white,
    alignItems: 'center',
    justifyContent: 'center',
  },
  chatBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: PARCEL_COLORS.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  pressed: {
    opacity: 0.9,
    transform: [{ scale: 0.96 }],
  },
  modalBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(13,12,11,0.55)',
    justifyContent: 'flex-end',
  },
  modalSheet: {
    backgroundColor: PARCEL_COLORS.white,
    borderTopLeftRadius: PARCEL_RADIUS.xl,
    borderTopRightRadius: PARCEL_RADIUS.xl,
    padding: 20,
    maxHeight: '75%',
    gap: 12,
  },
  modalHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  modalTitle: {
    color: PARCEL_COLORS.textPrimary,
    fontSize: 18,
    fontWeight: '800',
  },
  modalClose: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: PARCEL_COLORS.surface,
    alignItems: 'center',
    justifyContent: 'center',
  },
  modalScroll: {
    gap: 14,
    paddingBottom: 16,
  },
  proofBlock: {
    gap: 6,
  },
  proofLabel: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 12,
    fontWeight: '800',
    textTransform: 'uppercase',
  },
  proofImg: {
    width: '100%',
    height: 220,
    borderRadius: PARCEL_RADIUS.md,
    backgroundColor: PARCEL_COLORS.surface,
  },
  proofHint: {
    color: PARCEL_COLORS.textSecondary,
    fontSize: 13,
  },
});
