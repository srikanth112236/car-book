import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import {
  Bell,
  CheckCircle2,
  Gift,
  MapPin,
  Navigation,
  Share2,
  Sparkles,
  X,
} from 'lucide-react-native';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Pressable,
  ScrollView,
  Share,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { api, newIdempotencyKey } from '../../api/client';
import { colors, fonts, radii, spacing } from '../../theme/tokens';
import { LaunchSoonModal } from './LaunchSoonModal';

const p = colors.light;
const DEFAULT_VOTE_TARGET = 100;

export type NearbyLiveZone = {
  zoneId: string;
  name: string;
  city?: string;
  distanceKm: number;
  centroid?: { lat: number; lng: number } | null;
  enabledVehicleClasses?: string[];
  paymentMethods?: string[];
  maxRoadKm?: number;
};

type ZoneRequestResponse = {
  saved: boolean;
  pincode: string;
  requestCount: number;
  targetVotes?: number;
  voterRank?: number;
};

type Props = {
  pincode?: string;
  city?: string;
  lat: number;
  lng: number;
  initialVoteCount?: number;
  targetVotes?: number;
  nearestZones: NearbyLiveZone[];
  onSelectZone: (zone: NearbyLiveZone) => void;
};

export function OutOfZoneCard({
  pincode,
  city,
  lat,
  lng,
  initialVoteCount = 0,
  targetVotes = DEFAULT_VOTE_TARGET,
  nearestZones,
  onSelectZone,
}: Props) {
  const [sheetOpen, setSheetOpen] = useState(false);
  const [launchModalOpen, setLaunchModalOpen] = useState(true);
  const autoShownPinRef = useRef<string | null>(
    String(pincode ?? '').replace(/\D+/g, '').slice(0, 6) || 'unknown',
  );
  const [savedCount, setSavedCount] = useState<number | null>(null);
  const [goalVotes, setGoalVotes] = useState<number>(Math.max(10, targetVotes));
  const [voterRank, setVoterRank] = useState<number | null>(null);
  const [reqError, setReqError] = useState<string | null>(null);

  const label = [pincode?.trim(), city?.trim()].filter(Boolean).join(' · ') || 'your area';
  const normalizedPin = String(pincode ?? '').replace(/\D+/g, '').slice(0, 6);
  const voteStorageKey = `kwiqdo_zone_vote_${normalizedPin || 'unknown'}`;

  // Hydrate previously saved vote status so reloading the app keeps the
  // Coming Soon screen in "voted" state until the zone actually activates.
  useEffect(() => {
    let active = true;
    SecureStore.getItemAsync(voteStorageKey)
      .then((raw) => {
        if (!active || !raw) return;
        const parsed = JSON.parse(raw) as { count?: number; rank?: number };
        if (typeof parsed.count === 'number') setSavedCount(parsed.count);
        if (typeof parsed.rank === 'number') setVoterRank(parsed.rank);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, [voteStorageKey]);

  // Always show the 50/50 Coming Soon modal first whenever the out-of-zone PIN changes.
  useEffect(() => {
    const key = normalizedPin || 'unknown';
    if (autoShownPinRef.current !== key) {
      autoShownPinRef.current = key;
      setLaunchModalOpen(true);
    }
  }, [normalizedPin]);
  const displayCount = Math.max(savedCount ?? 0, initialVoteCount);
  const pct = Math.min(100, Math.round((displayCount / goalVotes) * 100));
  const remaining = Math.max(0, goalVotes - displayCount);

  const notifyMutation = useMutation({
    mutationFn: () =>
      api<ZoneRequestResponse>('/portal/rides/zone-requests', {
        method: 'POST',
        idempotencyKey: newIdempotencyKey(),
        body: {
          ...(/^[1-9]\d{5}$/.test(normalizedPin) ? { pincode: normalizedPin } : {}),
          ...(city?.trim() ? { city: city.trim() } : {}),
          lat,
          lng,
        },
      }),
    onSuccess: (res) => {
      setReqError(null);
      const nextCount = res.requestCount;
      const nextRank = res.voterRank ?? res.requestCount;
      setSavedCount(nextCount);
      setVoterRank(nextRank);
      if (res.targetVotes && res.targetVotes > 0) {
        setGoalVotes(res.targetVotes);
      }
      const key = /^[1-9]\d{5}$/.test(res.pincode)
        ? `kwiqdo_zone_vote_${res.pincode}`
        : voteStorageKey;
      void SecureStore.setItemAsync(
        key,
        JSON.stringify({ count: nextCount, rank: nextRank }),
      ).catch(() => undefined);
    },
    onError: (err: Error) => {
      setReqError(err.message || 'Could not save your vote right now.');
    },
  });

  const handleShare = async () => {
    const areaText = city?.trim() || (normalizedPin ? `PIN ${normalizedPin}` : 'our area');
    const pinParam = normalizedPin ? `?pin=${normalizedPin}` : '';
    try {
      await Share.share({
        message: `Help unlock Kwiqdo rides in ${areaText}! ${displayCount}/${goalVotes} neighbors voted. Add your vote now: kwiqdo://invite${pinParam}`,
      });
    } catch {
      // User dismissed share sheet.
    }
  };

  return (
    <>
      {/* Full-Screen 50/50 Coming Soon Modal shown FIRST on Home when out of zone */}
      <LaunchSoonModal
        visible={launchModalOpen}
        onClose={() => setLaunchModalOpen(false)}
        label={label}
        areaName={city?.trim() || (normalizedPin ? `PIN ${normalizedPin}` : 'your area')}
        displayCount={displayCount}
        voterRank={voterRank}
        hasVoted={savedCount !== null}
        voting={notifyMutation.isPending}
        reqError={reqError}
        nearbyCount={Math.min(3, nearestZones.length)}
        onVote={() => notifyMutation.mutate()}
        onShare={() => void handleShare()}
        onOpenNearby={() => setSheetOpen(true)}
      />

      {/* Nearby Live Zones Bottom Sheet */}
      <Modal
        visible={sheetOpen}
        transparent
        animationType="slide"
        onRequestClose={() => setSheetOpen(false)}
      >
        <View style={styles.modalBackdrop}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Close nearby zones"
            style={styles.backdropDismiss}
            onPress={() => setSheetOpen(false)}
          />
          <View style={styles.modalSheet}>
            <View style={styles.sheetHandle} />
            <View style={styles.modalHead}>
              <View style={{ flex: 1 }}>
                <Text style={styles.modalTitle}>Nearby Live Zones</Text>
                <Text style={styles.modalSub}>Explore active pickup areas &amp; live fares</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close nearby zones"
                onPress={() => setSheetOpen(false)}
                style={styles.closeBtn}
              >
                <X color={p.onSurface} size={18} />
              </Pressable>
            </View>
            <ScrollView contentContainerStyle={styles.zoneList} showsVerticalScrollIndicator={false}>
              {nearestZones.slice(0, 3).map((zone) => {
                const vehicles = (zone.enabledVehicleClasses ?? []).slice(0, 4).join(' · ');
                return (
                  <View key={zone.zoneId} style={styles.zoneItem}>
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.zoneName}>{zone.name}</Text>
                      <Text style={styles.zoneMeta}>
                        {[zone.city, `${zone.distanceKm.toFixed(1)} km away`]
                          .filter(Boolean)
                          .join(' · ')}
                      </Text>
                      {vehicles ? (
                        <Text style={styles.zoneVehicles} numberOfLines={1}>
                          {vehicles}
                        </Text>
                      ) : null}
                    </View>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`Set pickup in ${zone.name}`}
                      onPress={() => {
                        setSheetOpen(false);
                        onSelectZone(zone);
                      }}
                      style={({ pressed }) => [styles.setPickupBtn, pressed && styles.pressed]}
                    >
                      <Text style={styles.setPickupText}>Set pickup</Text>
                    </Pressable>
                  </View>
                );
              })}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: p.surfaceContainerLowest,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#D1FAE5',
    padding: 13,
    gap: 10,
    marginBottom: spacing.sm,
  },
  topRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 10 },
  pulseWrap: { paddingTop: 1 },
  iconCircle: {
    width: 34,
    height: 34,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    alignItems: 'center',
    justifyContent: 'center',
  },
  headerCopy: { flex: 1, gap: 2 },
  titleRow: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  title: { fontFamily: fonts.extrabold, fontSize: 14.5, color: p.onSurface, lineHeight: 19 },
  sub: { fontFamily: fonts.regular, fontSize: 12, color: p.onSurfaceVariant, lineHeight: 17 },
  progressBox: { gap: 5 },
  progressMeta: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  progressLabel: { fontFamily: fonts.bold, fontSize: 11.5, color: '#065F46' },
  progressHint: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  progressTrack: {
    height: 6,
    borderRadius: radii.full,
    backgroundColor: '#E5E7EB',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
    borderRadius: radii.full,
    backgroundColor: p.primary,
  },
  errText: { fontFamily: fonts.bold, fontSize: 12, color: p.error },
  actionRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  primaryBtn: {
    flex: 1.35,
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  primaryBtnText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: p.onPrimary },
  shareBtn: {
    flex: 1.35,
    minHeight: 46,
    borderRadius: radii.full,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#6EE7B7',
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6,
    paddingHorizontal: 12,
  },
  shareBtnText: { fontFamily: fonts.extrabold, fontSize: 13.5, color: '#065F46' },
  nearbyBtn: {
    flex: 1,
    minHeight: 46,
    borderRadius: radii.full,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLow,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 5,
    paddingHorizontal: 10,
  },
  nearbyBtnText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onSurface },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
    paddingTop: 2,
    borderTopWidth: 1,
    borderTopColor: '#F1F5F2',
  },
  perkRow: { flexDirection: 'row', alignItems: 'center', gap: 5, flex: 1 },
  perkText: { fontFamily: fonts.medium, fontSize: 11.5, color: p.onSurfaceVariant },
  votedPill: { flexDirection: 'row', alignItems: 'center', gap: 4 },
  votedPillText: { fontFamily: fonts.bold, fontSize: 11.5, color: '#047857' },
  referLink: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4 },
  referText: { fontFamily: fonts.bold, fontSize: 11.5, color: p.primary },
  pressed: { opacity: 0.82 },
  modalBackdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: 'rgba(0,0,0,0.45)' },
  backdropDismiss: { flex: 1 },
  modalSheet: {
    backgroundColor: p.background,
    borderTopLeftRadius: radii.xl,
    borderTopRightRadius: radii.xl,
    paddingHorizontal: spacing.pageMargin,
    paddingTop: 10,
    paddingBottom: spacing.lg,
    gap: spacing.sm,
    maxHeight: '65%',
  },
  sheetHandle: {
    width: 38,
    height: 4,
    borderRadius: 2,
    backgroundColor: '#CBD5E1',
    alignSelf: 'center',
    marginBottom: 4,
  },
  modalHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 },
  modalTitle: { fontFamily: fonts.extrabold, fontSize: 17, color: p.onSurface },
  modalSub: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  closeBtn: {
    width: 44,
    height: 44,
    borderRadius: radii.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: p.surfaceContainerLow,
  },
  zoneList: { gap: 10, paddingBottom: spacing.md },
  zoneItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    padding: 12,
    borderRadius: radii.md,
    borderWidth: 1,
    borderColor: p.outlineVariant,
    backgroundColor: p.surfaceContainerLowest,
  },
  zoneName: { fontFamily: fonts.extrabold, fontSize: 14, color: p.onSurface },
  zoneMeta: { fontFamily: fonts.medium, fontSize: 12, color: p.onSurfaceVariant },
  zoneVehicles: { fontFamily: fonts.bold, fontSize: 11, color: p.primary },
  setPickupBtn: {
    minHeight: 44,
    borderRadius: radii.full,
    backgroundColor: p.primary,
    paddingHorizontal: 14,
    alignItems: 'center',
    justifyContent: 'center',
  },
  setPickupText: { fontFamily: fonts.bold, fontSize: 12.5, color: p.onPrimary },
});
