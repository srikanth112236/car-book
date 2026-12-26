import * as Haptics from 'expo-haptics';
import { Image } from 'expo-image';
import { Share2 } from 'lucide-react-native';
import { memo, useCallback } from 'react';
import { Pressable, Share, StyleSheet, Text, View } from 'react-native';
import Animated, {
  Extrapolation,
  interpolate,
  useAnimatedStyle,
  useSharedValue,
  type SharedValue,
} from 'react-native-reanimated';
import { CUSTOMER_MASCOT_3D_ASSETS } from '../../constants/assets3d';
import { colors, elevation, fonts, radii, semantic, spacing } from '../../theme/tokens';

const p = colors.light;

type HomeBonusFooterProps = {
  scrollY?: SharedValue<number>;
};

export const HomeBonusFooter = memo(function HomeBonusFooter({ scrollY }: HomeBonusFooterProps) {
  const fallbackScrollY = useSharedValue(0);
  const activeScrollY = scrollY ?? fallbackScrollY;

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

  // Scroll-linked playful parallax glide + subtle 3D tilt on mascot card
  const artParallaxStyle = useAnimatedStyle(() => {
    const y = activeScrollY ? activeScrollY.value : 0;
    return {
      transform: [
        {
          translateY: interpolate(y, [80, 520], [16, -4], Extrapolation.CLAMP),
        },
        {
          rotate: `${interpolate(y, [80, 520], [-3, 1], Extrapolation.CLAMP)}deg`,
        },
        {
          scale: interpolate(y, [80, 520], [0.95, 1.03], Extrapolation.CLAMP),
        },
      ],
    };
  });

  return (
    <View style={styles.wrap}>
      <View style={styles.card}>
        <View style={styles.copyCol}>
          <Text style={styles.eyebrow}>INVITE &amp; EARN</Text>
          <Text style={styles.title}>Invite friends to Kwiqdo</Text>
          <Text style={styles.sub}>Quick pickups and locked fares.</Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Share Kwiqdo app"
            onPress={() => void handleShare()}
            style={({ pressed }) => [styles.shareBtn, pressed && styles.pressed]}
          >
            <Share2 color={p.onPrimary} size={14} strokeWidth={2.4} />
            <Text style={styles.shareBtnText}>Share</Text>
          </Pressable>
        </View>

        <Animated.View style={[styles.artFrame, artParallaxStyle]}>
          <Image
            source={CUSTOMER_MASCOT_3D_ASSETS.referral}
            style={styles.artImg}
            contentFit="contain"
            cachePolicy="memory-disk"
            transition={220}
          />
        </Animated.View>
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
    backgroundColor: semantic.darkSurface,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.24)',
    padding: 14,
    overflow: 'hidden',
    ...elevation.floating,
  },
  copyCol: { flex: 1, gap: 4 },
  eyebrow: {
    fontFamily: fonts.bold,
    fontSize: 10,
    color: semantic.gold,
    letterSpacing: 1.4,
  },
  title: {
    fontFamily: fonts.extrabold,
    fontSize: 16.5,
    color: p.onPrimary,
    lineHeight: 21,
  },
  sub: {
    fontFamily: fonts.medium,
    fontSize: 11.5,
    color: 'rgba(209, 250, 229, 0.8)',
    lineHeight: 16,
  },
  shareBtn: {
    alignSelf: 'flex-start',
    marginTop: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    backgroundColor: p.primary,
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.35)',
    borderRadius: radii.full,
    paddingHorizontal: 14,
    paddingVertical: 9,
  },
  shareBtnText: {
    fontFamily: fonts.bold,
    fontSize: 12,
    color: p.onPrimary,
  },
  artFrame: {
    width: 78,
    height: 90,
    borderRadius: radii.md,
    backgroundColor: '#FFFFFF',
    alignItems: 'center',
    justifyContent: 'center',
    padding: 5,
    ...elevation.floating,
  },
  artImg: { width: 68, height: 80 },
  signature: {
    fontFamily: fonts.semibold,
    fontSize: 11,
    color: p.outline,
    textAlign: 'center',
    letterSpacing: 0.4,
    paddingBottom: 6,
  },
  pressed: { opacity: 0.84, transform: [{ scale: 0.97 }] },
});
