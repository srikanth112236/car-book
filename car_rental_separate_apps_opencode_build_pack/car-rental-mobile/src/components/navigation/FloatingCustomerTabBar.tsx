import type { Tabs } from 'expo-router';
import * as Haptics from 'expo-haptics';
import { Home, LayoutGrid, Package, User } from 'lucide-react-native';
import { memo, useCallback, useEffect, useMemo, useState, type ComponentProps, type ComponentType } from 'react';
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
  cancelAnimation,
  useAnimatedStyle,
  useSharedValue,
  withSpring,
} from 'react-native-reanimated';
import Svg, { Defs, LinearGradient, Rect, Stop } from 'react-native-svg';
import { useI18n, type I18nKey } from '../../lib/i18n';
import { elevation, fonts, radii } from '../../theme/tokens';

type TabIcon = ComponentType<{ color?: string; size?: number; strokeWidth?: number }>;

const TAB_META: Record<string, { labelKey: I18nKey; fallback: string; Icon: TabIcon }> = {
  home: { labelKey: 'tabRide', fallback: 'Ride', Icon: Home },
  services: { labelKey: 'tabServices', fallback: 'Services', Icon: LayoutGrid },
  parcel: { labelKey: 'tabParcel', fallback: 'Parcel', Icon: Package },
  profile: { labelKey: 'tabProfile', fallback: 'Profile', Icon: User },
};

const VISIBLE_ORDER = new Set(['home', 'services', 'parcel', 'profile']);
const DOCK_PADDING = 4;

/** Bottom inset clearance (dock height + offset + breathing room) for tab screens. */
export const CUSTOMER_TAB_BAR_CLEARANCE = 84;

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

/**
 * Compact floating Obsidian-Emerald capsule tab bar for Customer app.
 * Matches Captain's FloatingCaptainTabBar with spring-animated indicator,
 * subtle SVG glass sheen, haptics, and hidden-route filtering.
 */
export const FloatingCustomerTabBar = memo(function FloatingCustomerTabBar({
  state,
  descriptors,
  emitter,
  navigateToTab,
  insets,
}: TabBarProps) {
  const { t } = useI18n();
  const [innerWidth, setInnerWidth] = useState(0);
  const [keyboardVisible, setKeyboardVisible] = useState(false);

  const visibleRoutes = useMemo(
    () => state.routes.filter((r) => VISIBLE_ORDER.has(r.name)),
    [state.routes],
  );
  const currentRouteName = state.routes[state.index]?.name;
  const visibleActiveIndex = Math.max(
    0,
    visibleRoutes.findIndex((r) => r.name === currentRouteName),
  );

  const count = Math.max(1, visibleRoutes.length);
  const itemWidth = innerWidth > 0 ? innerWidth / count : 0;
  const activeIndex = useSharedValue(visibleActiveIndex);

  useEffect(() => {
    activeIndex.value = withSpring(visibleActiveIndex, {
      damping: 20,
      stiffness: 220,
      mass: 0.7,
    });
    return () => cancelAnimation(activeIndex);
  }, [activeIndex, visibleActiveIndex]);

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

  const bottomOffset = Math.max(insets.bottom, 10);

  return (
    <View pointerEvents="box-none" style={[styles.outerWrap, { bottom: bottomOffset }]}>
      <View style={styles.dock}>
        <View pointerEvents="none" style={styles.sheenLayer}>
          <Svg width="100%" height="100%">
            <Defs>
              <LinearGradient id="custDockSheen" x1="0" y1="0" x2="1" y2="1">
                <Stop offset="0" stopColor="#9FFDD3" stopOpacity="0.14" />
                <Stop offset="0.45" stopColor="#FFFFFF" stopOpacity="0.02" />
                <Stop offset="1" stopColor="#000000" stopOpacity="0.24" />
              </LinearGradient>
            </Defs>
            <Rect x="0" y="0" width="100%" height="100%" fill="url(#custDockSheen)" />
          </Svg>
        </View>

        <View onLayout={onInnerLayout} style={styles.innerRow}>
          <Animated.View pointerEvents="none" style={[styles.activePill, pillStyle]} />

          {visibleRoutes.map((route) => {
            const focused = route.name === currentRouteName;
            const { options } = descriptors[route.key];
            const meta = TAB_META[route.name];
            const label = meta
              ? t(meta.labelKey)
              : typeof options.title === 'string'
                ? options.title
                : route.name;
            const Icon = meta?.Icon ?? Home;
            const color = focused ? '#9FFDD3' : 'rgba(167, 243, 208, 0.68)';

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
              emitter.emit({ type: 'tabLongPress', target: route.key });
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
                  size={focused ? 19 : 18}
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
    left: 14,
    right: 14,
    alignItems: 'center',
  },
  dock: {
    width: '100%',
    maxWidth: 420,
    height: 58,
    borderRadius: radii.full,
    backgroundColor: '#051610',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.22)',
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
    backgroundColor: 'rgba(159, 253, 211, 0.14)',
    borderWidth: 1,
    borderColor: 'rgba(159, 253, 211, 0.34)',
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
    fontSize: 10,
    color: 'rgba(167, 243, 208, 0.68)',
    letterSpacing: 0.2,
  },
  labelActive: {
    fontFamily: fonts.bold,
    color: '#9FFDD3',
  },
});
