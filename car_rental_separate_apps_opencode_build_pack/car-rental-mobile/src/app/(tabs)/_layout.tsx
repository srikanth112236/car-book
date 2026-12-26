import { Redirect, Tabs } from 'expo-router';
import { useCallback, type ComponentProps } from 'react';
import { useSession } from '../../auth/SessionContext';
import { FloatingCustomerTabBar } from '../../components/navigation/FloatingCustomerTabBar';
import { useI18n } from '../../lib/i18n';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export default function TabsLayout() {
  const { ready, token } = useSession();
  const { t } = useI18n();

  const renderTabBar = useCallback(
    (props: TabBarProps) => <FloatingCustomerTabBar {...props} />,
    [],
  );

  if (!ready) return null;
  if (!token) return <Redirect href="/login" />;

  return (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen name="home" options={{ title: t('tabRide') }} />
      <Tabs.Screen name="services" options={{ title: t('tabServices') }} />
      <Tabs.Screen name="parcel" options={{ title: t('tabParcel') }} />
      <Tabs.Screen name="profile" options={{ title: t('tabProfile') }} />
      <Tabs.Screen name="bookings" options={{ href: null }} />
    </Tabs>
  );
}
