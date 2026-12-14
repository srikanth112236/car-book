import { Redirect, Tabs } from 'expo-router';
import { useSession } from '../../auth/SessionContext';

export default function TabsLayout() {
  const { token } = useSession();
  if (!token) return <Redirect href="/login" />;
  return (
    <Tabs screenOptions={{ headerShown: false }}>
      <Tabs.Screen name="bookings" options={{ title: 'Trips' }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}
