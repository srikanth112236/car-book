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
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { queryClient } from '../api/queryClient';
import { SessionProvider, useSession } from '../auth/SessionContext';
import { AnimatedSplash } from '../components/AnimatedSplash';
import { GlobalOfferOverlay } from '../components/GlobalOfferOverlay';
import { GlobalParcelOfferOverlay } from '../components/GlobalParcelOfferOverlay';
import { OfflineQueueBanner } from '../components/OfflineQueueBanner';
import { ParcelActiveBar } from '../components/ParcelActiveBar';
import { RentalActiveBar } from '../components/RentalActiveBar';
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
import { loadCaptainLanguage } from '../lib/language';
import {
  loadNotificationPreferences,
  shouldDisplayForEvent,
} from '../lib/notificationPrefs';
import { pushEventName, shouldDisplayPush } from '../lib/pushPolicy';
import { rewardQueryKeysForEvent } from '../lib/rewardsSync';
import { speakForPushEvent } from '../lib/voiceAlerts';
import { initSentry } from '../lib/sentry';
import '../lib/locationTask';

initSentry();
void loadNotificationPreferences();
void loadCaptainLanguage();
registerBackgroundPushHandler();
registerRichPushBackgroundHandler();
void ensureRichPushChannels();

Notifications.setNotificationHandler({
  handleNotification: async (notification) => {
    const content = notification.request.content;
    const data = (content.data ?? {}) as Record<string, unknown>;
    const allowed =
      shouldDisplayPush(data) &&
      shouldDisplayForEvent(pushEventName(data));
    if (allowed && data.localSound !== true && Boolean(pushEventName(data))) {
      showForegroundPushBanner({
        title: String(content.title ?? data.title ?? 'Kwiqdo Pilot'),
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
        void speakForPushEvent(event, data);
        const keys = rewardQueryKeysForEvent(event, 'captain');
        if (keys.length > 0) {
          for (const key of keys) {
            void queryClient.invalidateQueries({ queryKey: key as any });
          }
        } else if (event) {
          void queryClient.invalidateQueries();
        }
      },
    );
    const unsubNotifee = registerRichPushEventHandler(safeNavigate);
    return () => {
      unsubPush();
      unsubNotifee();
    };
  }, [queryClient]);
  return null;
}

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
  const [minSplashElapsed, setMinSplashElapsed] = useState(false);
  const [splashDone, setSplashDone] = useState(false);

  useEffect(() => {
    const fontTimer = setTimeout(() => setFontGateTimedOut(true), 3_000);
    const minSplashTimer = setTimeout(() => setMinSplashElapsed(true), 1_650);
    return () => {
      clearTimeout(fontTimer);
      clearTimeout(minSplashTimer);
    };
  }, []);

  const fontsReady = fontsLoaded || Boolean(fontError) || fontGateTimedOut;
  const appReady = ready && fontsReady;
  const canExitSplash = appReady && minSplashElapsed;

  const handleSplashExitComplete = useCallback(() => {
    setSplashDone(true);
  }, []);

  const splashStatusText = !fontsReady
    ? 'Loading cockpit…'
    : !ready
      ? 'Restoring shift session…'
      : 'Ready for duty';

  return (
    <View style={splashOverlayStyles.container}>
      <StatusBar style={splashDone ? 'dark' : 'light'} />
      {appReady ? (
        <>
          <Stack
            screenOptions={{
              headerShown: false,
              animation: 'slide_from_right',
              gestureEnabled: true,
              contentStyle: { backgroundColor: '#04140E' },
            }}
          >
            <Stack.Screen name="(tabs)" options={{ animation: 'fade' }} />
            <Stack.Screen name="(auth)" options={{ animation: 'fade' }} />
          </Stack>
          <NotificationRouter />
          <GlobalOfferOverlay />
          <GlobalParcelOfferOverlay />
          <ParcelActiveBar />
          <RentalActiveBar />
          <OfflineQueueBanner />
          <ForegroundPushBannerHost />
        </>
      ) : null}
      {!splashDone ? (
        <View style={StyleSheet.absoluteFill} pointerEvents={canExitSplash ? 'none' : 'auto'}>
          <AnimatedSplash
            exiting={canExitSplash}
            statusText={splashStatusText}
            onExitComplete={handleSplashExitComplete}
          />
        </View>
      ) : null}
    </View>
  );
}

const splashOverlayStyles = StyleSheet.create({
  container: {
    flex: 1,
  },
});

export default function RootLayout() {
  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <SafeAreaProvider>
        <QueryClientProvider client={queryClient}>
          <SessionProvider>
            <RootNavigator />
          </SessionProvider>
        </QueryClientProvider>
      </SafeAreaProvider>
    </GestureHandlerRootView>
  );
}
