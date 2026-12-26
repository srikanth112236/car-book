import { Tabs } from 'expo-router';
import { useCallback, type ComponentProps } from 'react';
import { FloatingCaptainTabBar } from '../../components/navigation/FloatingCaptainTabBar';
import { useCaptainI18n } from '../../lib/language';

type TabBarProps = Parameters<NonNullable<ComponentProps<typeof Tabs>['tabBar']>>[0];

export default function TabsLayout() {
  const { t } = useCaptainI18n();
  const renderTabBar = useCallback(
    (props: TabBarProps) => <FloatingCaptainTabBar {...props} />,
    [],
  );

  return (
    <Tabs
      tabBar={renderTabBar}
      screenOptions={{
        headerShown: false,
        animation: 'fade',
        tabBarHideOnKeyboard: true,
      }}
    >
      <Tabs.Screen name="home" options={{ title: t('tabHome') }} />
      <Tabs.Screen name="earnings" options={{ title: t('tabEarnings') }} />
      <Tabs.Screen name="profile" options={{ title: t('tabProfile') }} />
    </Tabs>
  );
}
