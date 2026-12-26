import * as Haptics from 'expo-haptics';
import { Image, type ImageContentFit, type ImageProps } from 'expo-image';
import React, { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Pressable,
  StyleSheet,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import Animated, {
  Easing,
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withRepeat,
  withSequence,
  withSpring,
  withTiming,
} from 'react-native-reanimated';

export type MascotPreset =
  | 'float'
  | 'pulse'
  | 'bounce'
  | 'shake'
  | 'tilt'
  | 'slide';

export interface MascotStageProps {
  source: ImageProps['source'];
  preset?: MascotPreset;
  size?: number;
  onPress?: () => void;
  haptic?: boolean;
  style?: StyleProp<ViewStyle>;
  contentFit?: ImageContentFit;
  accessibilityLabel?: string;
  testID?: string;
}

const TAP_SPRING = { damping: 14, stiffness: 280, mass: 0.8 };

export function MascotStage({
  source,
  preset = 'float',
  size = 140,
  onPress,
  haptic = true,
  style,
  contentFit = 'contain',
  accessibilityLabel,
  testID,
}: MascotStageProps) {
  const [reduceMotion, setReduceMotion] = useState(false);

  const translateX = useSharedValue(0);
  const translateY = useSharedValue(0);
  const scale = useSharedValue(1);
  const pressScale = useSharedValue(1);
  const rotate = useSharedValue(0);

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
    cancelAnimation(translateX);
    cancelAnimation(translateY);
    cancelAnimation(scale);
    cancelAnimation(rotate);

    translateX.value = 0;
    translateY.value = 0;
    scale.value = 1;
    rotate.value = 0;

    if (reduceMotion) return;

    switch (preset) {
      case 'float':
        translateY.value = withRepeat(
          withSequence(
            withTiming(-7, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
            withTiming(0, { duration: 1500, easing: Easing.inOut(Easing.sin) }),
          ),
          -1,
          false,
        );
        break;
      case 'pulse':
        scale.value = withRepeat(
          withSequence(
            withTiming(1.06, { duration: 900, easing: Easing.inOut(Easing.quad) }),
            withTiming(0.97, { duration: 900, easing: Easing.inOut(Easing.quad) }),
          ),
          -1,
          false,
        );
        break;
      case 'bounce':
        translateY.value = withRepeat(
          withSequence(
            withTiming(-12, { duration: 360, easing: Easing.out(Easing.quad) }),
            withSpring(0, { damping: 9, stiffness: 220 }),
            withTiming(0, { duration: 1100 }),
          ),
          -1,
          false,
        );
        break;
      case 'shake':
        rotate.value = withRepeat(
          withSequence(
            withTiming(-4, { duration: 90, easing: Easing.linear }),
            withTiming(4, { duration: 90, easing: Easing.linear }),
            withTiming(-3, { duration: 90, easing: Easing.linear }),
            withTiming(3, { duration: 90, easing: Easing.linear }),
            withTiming(0, { duration: 90, easing: Easing.out(Easing.quad) }),
            withTiming(0, { duration: 1400 }),
          ),
          -1,
          false,
        );
        break;
      case 'tilt':
        rotate.value = withRepeat(
          withSequence(
            withTiming(-3.5, { duration: 1300, easing: Easing.inOut(Easing.sin) }),
            withTiming(3.5, { duration: 1300, easing: Easing.inOut(Easing.sin) }),
          ),
          -1,
          false,
        );
        break;
      case 'slide':
        translateX.value = withRepeat(
          withSequence(
            withTiming(8, { duration: 1100, easing: Easing.inOut(Easing.cubic) }),
            withTiming(-8, { duration: 1100, easing: Easing.inOut(Easing.cubic) }),
          ),
          -1,
          false,
        );
        break;
    }

    return () => {
      cancelAnimation(translateX);
      cancelAnimation(translateY);
      cancelAnimation(scale);
      cancelAnimation(rotate);
    };
  }, [preset, reduceMotion, rotate, scale, translateX, translateY]);

  const animatedStyle = useAnimatedStyle(() => ({
    transform: [
      { translateX: translateX.value },
      { translateY: translateY.value },
      { scale: scale.value * pressScale.value },
      { rotate: `${rotate.value}deg` },
    ],
  }));

  const handlePressIn = () => {
    if (!onPress || reduceMotion) return;
    pressScale.value = withSpring(0.92, TAP_SPRING);
  };

  const handlePressOut = () => {
    if (!onPress || reduceMotion) return;
    pressScale.value = withSpring(1, TAP_SPRING);
  };

  const handlePress = () => {
    if (!onPress) return;
    if (haptic) {
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => {});
    }
    if (!reduceMotion) {
      pressScale.value = withSequence(
        withTiming(0.93, { duration: 70 }),
        withSpring(1, TAP_SPRING),
      );
    }
    onPress();
  };

  const imageNode = (
    <Animated.View
      style={[
        styles.stage,
        { width: size, height: size },
        animatedStyle,
        style,
      ]}
    >
      <Image
        source={source}
        contentFit={contentFit}
        transition={180}
        style={styles.image}
      />
    </Animated.View>
  );

  if (!onPress) {
    return imageNode;
  }

  return (
    <Pressable
      onPress={handlePress}
      onPressIn={handlePressIn}
      onPressOut={handlePressOut}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel}
      testID={testID}
      hitSlop={8}
    >
      {imageNode}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  stage: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  image: {
    width: '100%',
    height: '100%',
  },
});
