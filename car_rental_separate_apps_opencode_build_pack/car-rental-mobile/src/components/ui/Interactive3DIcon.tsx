import * as Haptics from 'expo-haptics';
import {
  Image,
  type ImageContentFit,
  type ImageProps,
  type ImageStyle,
} from 'expo-image';
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

export interface Interactive3DIconProps {
  source: ImageProps['source'];
  size?: number;
  onPress?: () => void;
  haptic?: boolean;
  glowColor?: string;
  showGlow?: boolean;
  selected?: boolean;
  tiltDeg?: number;
  contentFit?: ImageContentFit;
  style?: StyleProp<ViewStyle>;
  imageStyle?: StyleProp<ImageStyle>;
  accessibilityLabel?: string;
  testID?: string;
}

const PRESS_SPRING = { damping: 14, stiffness: 320, mass: 0.7 };
const RELEASE_SPRING = { damping: 12, stiffness: 260, mass: 0.8 };

export function Interactive3DIcon({
  source,
  size = 64,
  onPress,
  haptic = true,
  glowColor = '#FF5A1F',
  showGlow = false,
  selected = false,
  tiltDeg = 4,
  contentFit = 'contain',
  style,
  imageStyle,
  accessibilityLabel,
  testID,
}: Interactive3DIconProps) {
  const [reduceMotion, setReduceMotion] = useState(false);
  const scale = useSharedValue(1);
  const rotate = useSharedValue(0);
  const glowOpacity = useSharedValue(selected || showGlow ? 0.28 : 0);

  useEffect(() => {
    let mounted = true;
    AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (mounted) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});

    const subscription = AccessibilityInfo.addEventListener(
      'reduceMotionChanged',
      (enabled) => {
        setReduceMotion(Boolean(enabled));
      },
    );

    return () => {
      mounted = false;
      subscription.remove();
    };
  }, []);

  useEffect(() => {
    const target = selected ? 0.36 : showGlow ? 0.22 : 0;
    glowOpacity.set(
      reduceMotion ? target : withTiming(target, { duration: 180 }),
    );
  }, [glowOpacity, reduceMotion, selected, showGlow]);

  const animatedContainerStyle = useAnimatedStyle(() => ({
    transform: [
      { scale: scale.value },
      { rotate: `${rotate.value}deg` },
    ],
  }));

  const animatedGlowStyle = useAnimatedStyle(() => ({
    opacity: glowOpacity.value,
    transform: [{ scale: 0.94 + glowOpacity.value * 0.35 }],
  }));

  const handlePressIn = () => {
    if (!onPress) return;
    if (!reduceMotion) {
      scale.set(withSpring(0.92, PRESS_SPRING));
      rotate.set(withSpring(tiltDeg, PRESS_SPRING));
    }
    if (showGlow || selected) {
      glowOpacity.set(withTiming(0.45, { duration: 100 }));
    }
  };

  const handlePressOut = () => {
    if (!onPress) return;
    if (!reduceMotion) {
      scale.set(withSpring(1, RELEASE_SPRING));
      rotate.set(withSpring(0, RELEASE_SPRING));
    }
    glowOpacity.set(
      withTiming(selected ? 0.36 : showGlow ? 0.22 : 0, {
        duration: 180,
      }),
    );
  };

  const handlePress = () => {
    if (!onPress) return;
    if (haptic) {
      Haptics.selectionAsync().catch(() => {});
    }
    onPress();
  };

  const ringSize = size + 10;

  const content = (
    <Animated.View
      style={[
        styles.wrapper,
        { width: size, height: size },
        animatedContainerStyle,
        style,
      ]}
    >
      {(showGlow || selected) && (
        <Animated.View
          pointerEvents="none"
          style={[
            styles.glowRing,
            {
              width: ringSize,
              height: ringSize,
              borderRadius: ringSize / 2,
              backgroundColor: glowColor,
            },
            animatedGlowStyle,
          ]}
        />
      )}
      <Image
        source={source}
        contentFit={contentFit}
        transition={150}
        style={[styles.image, imageStyle]}
      />
    </Animated.View>
  );

  if (!onPress) {
    return content;
  }

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      hitSlop={6}
    >
      {content}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  glowRing: {
    position: 'absolute',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
