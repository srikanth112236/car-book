import type { Tabs } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Home, User, Wallet } from 'lucide-react-native';
import { memo, useCallback, useEffect, useState, type ComponentProps, type ComponentType } from 'react';
import {
  Keyboard,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  type LayoutChangeEvent,
} from 'react-native';
import Animated, {
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useCaptainI18n, type CaptainI18nKey } from '../../lib/language';
import { elevation, fonts, radii } from '../../theme/tokens';

type TabIcon = ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;

const TAB_META: Record<string, { labelKey: CaptainI18nKey; Icon: TabIcon }> = {
  home: { labelKey: 'tabHome', Icon: Home },
  earnings: { labelKey: 'tabEarnings', Icon: Wallet },
  profile: { labelKey: 'tabProfile', Icon: User },
};

const DOCK_PADDING = 5;

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Top-1% floating Obsidian-Emerald capsule tab bar with a spring-animated
 * sliding indicator, subtle SVG glass sheen, haptics, and tablet centering.
 */
export const FloatingCaptainTabBar = memo(function FloatingCaptainTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: TabBarProps) {
  const { t } = useCaptainI18n();
  const [innerWidth, setInnerWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const count = Math.max(1, state.routes.length);
  const itemWidth = innerWidth > 0 ? innerWidth / count : 0;
  const activeIndex = useSharedValue(state.index);

  useEffect(() => {
    activeIndex.value = withSpring(state.index, {
      damping: 20,
      stiffness: 210,
      mass: 0.7,
    });
  }, [activeIndex, state.index]);

  useEffect(() => {
    const showEvent = Platform.OS === 'ios' ? 'keyboardWillShow' : 'keyboardDidShow';
    const hideEvent = Platform.OS === 'ios' ? 'keyboardWillHide' : 'keyboardDidHide';
    const showSub = Keyboard.addListener(showEvent, () => setKeyboardVisible(true));
    const hideSub = Keyboard.addListener(hideEvent, () => setKeyboardVisible(false));
    return () => {
      showSub.remove();
      hideSub.remove();
    };
  }, []);

  const onInnerLayout = useCallback((e: LayoutChangeEvent) => {
    const w = e.nativeEvent.layout.width;
    if (w > 0) setInnerWidth(w);
  }, []);

  const pillStyle = useAnimatedStyle(() => ({
    width: itemWidth,
    transform: [{ translateX: activeIndex.value * itemWidth }],
    opacity: itemWidth > 0 ? 1 : 0,
  }));

  if (keyboardVisible) return null;

  const bottomOffset = Math.max(insets.bottom, 12);

  return (
    <View
      pointerEvents="box-none"
      style={[styles.outerWrap, { bottom: bottomOffset }]}
    >
      <View style={styles.dock}>
        {/* Subtle glass rim gradient sheen */}
        <View pointerEvents="none" style={styles.sheenLayer}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="dockSheen" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor="#A7F3D0" stopOpacity="0.14" />
                <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity="0.02" />
                <Stop offset="1" stopColor="#000000" stopOpacity="0.22" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#dockSheen)" />
          </Svg>
        </View>

        <View onLayout={onInnerLayout} style={styles.innerRow}>
          {/* Sliding active capsule */}
          <Animated.View pointerEvents="none" style={[styles.activePill, pillStyle]} />

          {state.routes.map((route, index) => {
            const focused = state.index === index;
            const { options } = descriptors[route.key];
            const meta = TAB_META[route.name];
            const label = meta
              ? t(meta.labelKey)
              : typeof options.title === 'string'
                ? options.title
                : route.name;
            const Icon = meta?.Icon ?? Home;
            const color = focused ? '#FCD34D' : 'rgba(167, 243, 208, 0.72)';

            const onPress = () => {
              const event = emitter.emit({
                type: 'tabPress',
                target: route.key,
                canPreventDefault: true,
              });
              if (!focused && !event.defaultPrevented) {
                void Haptics.selectionAsync().catch(() => {});
                navigateToTab(route.key);
              }
            };

            const onLongPress = () => {
              emitter.emit({
                type: 'tabLongPress',
                target: route.key,
              });
            };

            return (
              <Pressable
                key={route.key}
                accessibilityRole="tab"
                accessibilityState={{ selected: focused }}
                accessibilityLabel={options.tabBarAccessibilityLabel ?? label}
                testID={options.tabBarButtonTestID}
                onPress={onPress}
                onLongPress={onLongPress}
                style={({ pressed }) => [styles.tabBtn, pressed && styles.tabPressed]}
              >
                <Icon
                  color={color}
                  size={focused ? 21 : 20}
                  strokeWidth={focused ? 2.5 : 2}
                />
                <Text
                  style={[styles.label, focused && styles.labelActive]}
                  numberOfLines={1}
                  adjustsFontSizeToFit
                  minimumFontScale={0.8}
                  maxFontSizeMultiplier={1.15}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  outerWrap: {
    position: 'absolute',
    left: 16,
    right: 16,
    alignItems: 'center',
  },
  dock: {
    width: '100%',
    maxWidth: 420,
    height: 64,
    borderRadius: radii.full,
    backgroundColor: '#071A14',
    borderWidth: 1,
    borderColor: 'rgba(167, 243, 208, 0.22)',
    padding: DOCK_PADDING,
    overflow: 'hidden',
    ...elevation.floating,
  },
  sheenLayer: {
    position: 'absolute',
    top: 0,
    right: 0,
    bottom: 0,
    left: 0,
  },
  innerRow: {
    flex: 1,
    flexDirection: 'row',
    position: 'relative',
  },
  activePill: {
    position: 'absolute',
    top: 0,
    bottom: 0,
    left: 0,
    borderRadius: radii.full,
    backgroundColor: 'rgba(252, 211, 77, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(252, 211, 77, 0.34)',
  },
  tabBtn: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
    borderRadius: radii.full,
  },
  tabPressed: { opacity: 0.78 },
  label: {
    fontFamily: fonts.semibold,
    fontSize: 10.5,
    color: 'rgba(167, 243, 208, 0.72)',
    letterSpacing: 0.2,
  },
  labelActive: {
    fontFamily: fonts.bold,
    color: '#FCD34D',
  },
});
