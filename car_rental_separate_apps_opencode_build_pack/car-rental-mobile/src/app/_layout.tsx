import {
  Manrope_400Regular,
  Manrope_500Medium,
  Manrope_600SemiBold,
  Manrope_700Bold,
  Manrope_800ExtraBold,
  useFonts,
} from '@expo-google-fonts/manrope';
import { QueryClientProvider, useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { queryClient } from '../api/queryClient';
import { SessionProvider, useSession } from '../auth/SessionContext';
import { AlertOverlayHost } from '../components/AlertOverlayHost';
import { AnimatedSplash } from '../components/AnimatedSplash';
import { AppErrorBoundary } from '../components/AppErrorBoundary';
import { OfflineQueueBanner } from '../components/OfflineQueueBanner';
import { RentalActiveBar } from '../components/RentalActiveBar';
import { FloatingToastHost } from '../components/ui/FloatingToast';
import { GlobalStylePreviewHost } from '../components/notifications/NotificationStyleGallery';
import { GlobalCatalogPreviewHost } from '../components/notifications/NotificationCatalogExplorer';
import { PromoSurfaceHost } from '../components/promos/PromoSurfaceHost';
import {
  ForegroundPushBannerHost,
  showForegroundPushBanner,
} from '../components/notifications/ForegroundPushBanner';
import {
  registerBackgroundPushHandler,
  setupNotificationObservers,
} from '../lib/push';
import {
  ensureRichPushChannels,
  registerRichPushBackgroundHandler,
  registerRichPushEventHandler,
} from '../lib/richPushRenderer';
import { loadLanguage } from '../lib/i18n';
import {
  loadNotificationPreferences,
  shouldDisplayForEvent,
} from '../lib/notificationPrefs';
import { pushEventName, resolveNotificationRoute, shouldDisplayPush } from '../lib/pushPolicy';
import { rewardQueryKeysForEvent } from '../lib/rewardsSync';
import { initSentry } from '../lib/sentry';
import '../rider/locationTask';

initSentry();
void loadNotificationPreferences();
void loadLanguage();
registerBackgroundPushHandler();
registerRichPushBackgroundHandler();
void ensureRichPushChannels();

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const content = notification.request.content;
    const data = (content.data ?? {}) as Record<string, unknown>;
    const allowed = shouldDisplayPush(data) && shouldDisplayForEvent(pushEventName(data));
    // Local sound-only alerts must not spawn a duplicate banner on top of the rich FCM card.
    if (allowed && data.localSound !== true && Boolean(pushEventName(data))) {
      showForegroundPushBanner({
        title: String(content.title ?? data.title ?? 'Kwiqdo update'),
        body: String(content.body ?? data.body ?? ''),
        data,
      });
    }
    return {
      shouldShowAlert: false,
      shouldPlaySound: allowed,
      shouldSetBadge: false,
      shouldShowBanner: false,
      shouldShowList: false,
    };
  },
});

const PUSH_EVENT_QUERY_KEYS: Array<[string, readonly (readonly string[])[]]> = [
  ['ride.', [['ride-snapshot'], ['customer-active-ride'], ['customer-rides-history'], ['customer-profile-rides']]],
  ['ride_', [['ride-snapshot'], ['customer-active-ride'], ['customer-rides-history'], ['customer-profile-rides']]],
  ['payment', [['ride-payment'], ['ride-receipt'], ['ride-snapshot'], ['customer-active-ride']]],
  ['split', [['ride-split'], ['ride-payment'], ['ride-snapshot']]],
  ['chat', [['ride-chat']]],
  ['pool', [['ride-snapshot']]],
  ['rental', [['ride-snapshot'], ['customer-active-ride']]],
  ['receipt', [['ride-receipt'], ['customer-rides-history']]],
  ['booking', [['customer-rides-history'], ['customer-profile-rides']]],
  ['promo', [['in-app-promos']]],
];

function NotificationRouter() {
  const queryClient = useQueryClient();
  useEffect(() => {
    const safeNavigate = (route: string) => {
      try {
        router.push(route as never);
      } catch {
        /* navigation not ready; ignore */
      }
    };
    const unsubPush = setupNotificationObservers(
      safeNavigate,
      (data) => {
        const event = pushEventName(data);
        if (event.startsWith('zone.')) {
          void queryClient.invalidateQueries({ queryKey: ['ride-serviceability'] });
          return;
        }
        const keys = rewardQueryKeysForEvent(event, 'customer');
        if (keys.length > 0) {
          for (const key of keys) {
            void queryClient.invalidateQueries({ queryKey: key as any });
          }
          return;
        }
        const normalized = event.toLowerCase();
        if (!normalized) return;
        for (const [prefix, queryKeys] of PUSH_EVENT_QUERY_KEYS) {
          if (normalized.startsWith(prefix)) {
            for (const key of queryKeys) {
              void queryClient.invalidateQueries({ queryKey: key as any });
            }
            return;
          }
        }
      },
    );
    const unsubNotifee = registerRichPushEventHandler(safeNavigate, (actionId, data) => {
      if (actionId === 'dismiss') return;
      const route = resolveNotificationRoute('customer', data) ?? data.deepLink;
      if (route) safeNavigate(route);
    });
    return () => {
      unsubPush();
      unsubNotifee();
    };
  }, [queryClient]);
  return null;
}

const HOLD_SPLASH_FOR_PREVIEW = false;

function RootNavigator() {
  const { ready } = useSession();
  const [fontsLoaded, fontError] = useFonts({
    Manrope_400Regular,
    Manrope_500Medium,
    Manrope_600SemiBold,
    Manrope_700Bold,
    Manrope_800ExtraBold,
  });
  const [fontGateTimedOut, setFontGateTimedOut] = useState(false);
  const [previewDismissed, setPreviewDismissed] = useState(!HOLD_SPLASH_FOR_PREVIEW);

  useEffect(() => {
    const timer = setTimeout(() => setFontGateTimedOut(true), 3_000);
    return () => clearTimeout(timer);
  }, []);

  const fontsReady = fontsLoaded || Boolean(fontError) || fontGateTimedOut;

  if (!ready || !fontsReady || !previewDismissed) {
    return (
      <>
        <StatusBar style="light" />
        <AnimatedSplash
          previewMode={HOLD_SPLASH_FOR_PREVIEW && ready && fontsReady}
          onContinue={() => setPreviewDismissed(true)}
        />
      </>
    );
  }
  return (
    <>
      <StatusBar style="dark" />
      <Stack
        screenOptions={{
          headerShown: false,
          animation: 'slide_from_right',
          gestureEnabled: true,
        }}
      >
        <Stack.Screen
          name="ride/location-picker"
          options={{
            presentation: 'fullScreenModal',
            animation: 'slide_from_bottom',
          }}
        />
      </Stack>
      <NotificationRouter />
      <AlertOverlayHost />
      <RentalActiveBar />
      <OfflineQueueBanner />
      <FloatingToastHost />
      <ForegroundPushBannerHost />
      {__DEV__ ? <GlobalStylePreviewHost /> : null}
      {__DEV__ ? <GlobalCatalogPreviewHost /> : null}
      <PromoSurfaceHost />
    </>
  );
}

export default function Layout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <AppErrorBoundary>
              <RootNavigator />
            </AppErrorBoundary>
          </SessionProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
