import { Image } from 'expo-image';
import { Award, X } from 'lucide-react-native';
import { memo } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import Animated, { FadeIn, FadeInDown } from 'react-native-reanimated';
import { ASSETS_3D } from '../../constants/assets3d';
import {
  formatLoyaltyTimeLeft,
  loyaltyBadgeSubtitle,
  loyaltyStreakRows,
  loyaltyTierLabel,
  loyaltyTierTone,
  type LoyaltySnapshot,
} from '../../lib/loyalty-view';
import { captainTheme, colors, elevation, fonts, radii } from '../../theme/tokens';
import { StatusPill } from '../ui/Primitives';

const p = colors.light;

type LoyaltyPerksModalProps = {
  visible: boolean;
  loyalty: LoyaltySnapshot | null;
  nowMs: number;
  onClose: () => void;
};

export const LoyaltyPerksModal = memo(function LoyaltyPerksModal({
  visible,
  loyalty,
  nowMs,
  onClose,
}: LoyaltyPerksModalProps) {
  if (!loyalty) return null;
  const streaks = loyaltyStreakRows(loyalty);

  return (
    <Modal visible={visible} transparent animationType="none" onRequestClose={onClose}>
      <Animated.View entering={FadeIn.duration(180)} style={styles.backdrop}>
        <Animated.View
          entering={FadeInDown.springify().damping(20).stiffness(210)}
          style={styles.sheet}
        >
          <View style={styles.header}>
            <View style={styles.badgeWrap}>
              <Image
                source={ASSETS_3D.mascot.trophy}
                style={styles.badgeImg}
                contentFit="cover"
                cachePolicy="memory-disk"
              />
            </View>
            <View style={styles.headerCopy}>
              <Text style={styles.eyebrow}>LOYALTY TIER</Text>
              <Text style={styles.title}>{loyaltyTierLabel(loyalty.tier)}</Text>
            </View>
            <StatusPill label={loyalty.tier.name} tone={loyaltyTierTone(loyalty.tier.code)} />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close loyalty modal"
              onPress={onClose}
              style={({ pressed }) => [styles.closeBtn, pressed && styles.pressed]}
            >
              <X color={p.onSurface} size={18} strokeWidth={2.5} />
            </Pressable>
          </View>

          <ScrollView showsVerticalScrollIndicator={false} contentContainerStyle={styles.body}>
            {streaks.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>STREAKS</Text>
                <View style={styles.streakGrid}>
                  {streaks.map((row) => (
                    <View key={row.key} style={styles.streakTile}>
                      <Text style={styles.streakLabel}>{row.label.toUpperCase()}</Text>
                      <Text style={styles.streakVal}>{row.currentLabel}</Text>
                      <Text style={styles.streakMeta}>{row.bestLabel}</Text>
                      {row.graceNote ? (
                        <Text style={styles.streakGrace}>{row.graceNote}</Text>
                      ) : null}
                      <Text style={styles.streakReset}>
                        {formatLoyaltyTimeLeft(row.resetsAt, nowMs)}
                      </Text>
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            <Text style={styles.sectionLabel}>TIER PERKS</Text>
            {loyalty.perks.length === 0 ? (
              <View style={styles.emptyBox}>
                <Award color={p.primary} size={20} strokeWidth={2.2} />
                <Text style={styles.emptyText}>
                  Complete more trips to unlock Silver perks (priority support, penalty-free cancels) and higher tiers.
                </Text>
              </View>
            ) : (
              <View style={styles.list}>
                {loyalty.perks.map((perk) => (
                  <View key={perk.code} style={styles.perkRow}>
                    <View style={styles.perkDot} />
                    <Text style={styles.perkText}>{perk.valueLabel || perk.label}</Text>
                  </View>
                ))}
              </View>
            )}

            {loyalty.badges.length > 0 ? (
              <>
                <Text style={styles.sectionLabel}>
                  EARNED BADGES ({loyalty.badges.length})
                </Text>
                <View style={styles.badgesGrid}>
                  {loyalty.badges.map((badge) => (
                    <View key={badge.code} style={styles.badgeCard}>
                      <Text style={styles.badgeTitle}>{badge.title}</Text>
                      <Text style={styles.badgeSub}>{loyaltyBadgeSubtitle(badge)}</Text>
                    </View>
                  ))}
                </View>
              </>
            ) : null}

            <Text style={styles.disclosure}>{loyalty.disclosure}</Text>
          </ScrollView>
        </Animated.View>
      </Animated.View>
    </Modal>
  );
});

const styles = StyleSheet.create({
  backdrop: {
    flex: 1,
    backgroundColor: 'rgba(4, 16, 12, 0.68)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: 16,
  },
  sheet: {
    width: '100%',
    maxWidth: 440,
    maxHeight: '80%',
    backgroundColor: '#FFFFFF',
    borderRadius: 26,
    padding: 18,
    gap: 12,
    ...elevation.floating,
  },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  badgeWrap: {
    width: 44,
    height: 44,
    borderRadius: 14,
    overflow: 'hidden',
    backgroundColor: captainTheme.obsidian,
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.35)',
  },
  badgeImg: { width: '100%', height: '100%' },
  headerCopy: { flex: 1, gap: 1 },
  eyebrow: {
    fontFamily: fonts.extrabold,
    fontSize: 9.5,
    color: p.primary,
    letterSpacing: 0.8,
  },
  title: { fontFamily: fonts.extrabold, fontSize: 16.5, color: p.onBackground },
  closeBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    backgroundColor: captainTheme.surfaceMuted,
    alignItems: 'center',
    justifyContent: 'center',
  },
  body: { gap: 11, paddingBottom: 4 },
  sectionLabel: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: p.onSurfaceVariant,
    letterSpacing: 0.8,
  },
  streakGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  streakTile: {
    width: '48.5%',
    backgroundColor: captainTheme.surfaceMuted,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: '#E5ECE7',
    padding: 10,
    gap: 2,
  },
  streakLabel: { fontFamily: fonts.bold, fontSize: 9.5, color: p.onSurfaceVariant, letterSpacing: 0.5 },
  streakVal: { fontFamily: fonts.extrabold, fontSize: 16, color: p.onBackground, fontVariant: ['tabular-nums'] },
  streakMeta: { fontFamily: fonts.medium, fontSize: 11, color: p.onSurfaceVariant },
  streakGrace: { fontFamily: fonts.bold, fontSize: 10.5, color: '#B45309' },
  streakReset: { fontFamily: fonts.semibold, fontSize: 10.5, color: p.primary },
  emptyBox: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    backgroundColor: captainTheme.surfaceMuted,
    borderRadius: radii.lg,
    padding: 12,
  },
  emptyText: { flex: 1, fontFamily: fonts.medium, fontSize: 12.5, color: p.onSurfaceVariant, lineHeight: 17 },
  list: { gap: 7 },
  perkRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 9,
    backgroundColor: '#ECFDF5',
    borderWidth: 1,
    borderColor: '#A7F3D0',
    borderRadius: radii.md,
    paddingHorizontal: 12,
    paddingVertical: 9,
  },
  perkDot: { width: 7, height: 7, borderRadius: 3.5, backgroundColor: p.primary },
  perkText: { flex: 1, fontFamily: fonts.bold, fontSize: 13, color: p.onBackground },
  badgesGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  badgeCard: {
    width: '48.5%',
    backgroundColor: '#FFFBEB',
    borderWidth: 1,
    borderColor: '#FDE68A',
    borderRadius: radii.lg,
    padding: 10,
    gap: 2,
  },
  badgeTitle: { fontFamily: fonts.extrabold, fontSize: 12.5, color: '#92400E' },
  badgeSub: { fontFamily: fonts.medium, fontSize: 11, color: '#B45309' },
  disclosure: { fontFamily: fonts.medium, fontSize: 11, color: p.outline, lineHeight: 15 },
  pressed: { opacity: 0.78 },
});
