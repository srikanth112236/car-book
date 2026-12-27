import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { router } from 'expo-router';
import { Gift, Share2 } from 'lucide-react-native';
import { memo, useCallback } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import { CUSTOMER_MASCOT_3D_ASSETS } from '../../constants/assets3d';
import { colors, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;

export const HomeBonusFooter = memo(function HomeBonusFooter() {
  const handleOpenRewards = useCallback(() => {
    void Haptics.selectionAsync().catch(() => undefined);
    router.push('/rewards');
  }, []);

  const handleShare = useCallback(async () => {
    void Haptics.selectionAsync().catch(() => undefined);
    try {
      await Share.share({
        message:
          'Ride smarter with Kwiqdo — locked fares on Bike, Auto, Cab & Parcel with live tracking.',
      });
    } catch {
      // User dismissed share sheet.
    }
  }, []);

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.copyCol}>
          <Text style={styles.eyebrow}>INVITE &amp; EARN</Text>
          <Text style={styles.title}>Invite friends to Kwiqdo</Text>
          <Text style={styles.sub}>Get your referral code and track rewards.</Text>
          <View style={styles.actions}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Open referral code and rewards"
              onPress={handleOpenRewards}
              style={({ pressed }) => [styles.primaryBtn, pressed && styles.pressed]}
            >
              <Gift color={p.onPrimary} size={14} strokeWidth={2.4} />
              <Text style={styles.primaryBtnText}>Get code</Text>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Share Kwiqdo app"
              onPress={() => void handleShare()}
              style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
            >
              <Share2 color={p.primary} size={14} strokeWidth={2.4} />
              <Text style={styles.shareBtnText}>Share</Text>
            </Pressable>
          </View>
        </View>

        <View style={styles.artFrame}>
          <Image
            source={CUSTOMER_MASCOT_3D_ASSETS.referral}
            style={styles.artImg}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={220}
          />
        </View>
      </View>

      <Text style={styles.signature}>Kwiqdo · Locked fares, live tracked</Text>
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { gap: spacing.md, paddingTop: 4 },
  card: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    borderRadius: radii.lg,
    backgroundColor: semantic.brand.bg,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    padding: 14,
  },
  copyCol: { flex: 1, gap: 4 },
  eyebrow: {
    fontFamily: fonts.bold,
    fontSize: 11,
    color: p.primary,
    letterSpacing: 1.0,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 16,
    color: p.onBackground,
    lineHeight: 22,
  },
  sub: {
    fontFamily: fonts.medium,
    fontSize: 12.5,
    color: p.onSurfaceVariant,
    lineHeight: 18,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    marginTop: 6,
  },
  primaryBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: p.primary,
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  primaryBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.onPrimary,
  },
  shareBtn: {
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    borderRadius: radii.full,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  shareBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    color: p.primary,
  },
  artFrame: {
    width: 74,
    height: 86,
    borderRadius: radii.md,
    backgroundColor: p.surfaceContainerLowest,
    borderWidth: 1,
    borderColor: semantic.brand.border,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 5,
  },
  artImg: { width: 64, height: 76 },
  signature: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: p.outline,
    textAlign: 'center',
    letterSpacing: 0.4,
    paddingBottom: 6,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
});
