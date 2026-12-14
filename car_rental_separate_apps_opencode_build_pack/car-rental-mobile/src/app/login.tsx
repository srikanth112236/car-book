import { Redirect } from 'expo-router';
import { useSession } from '../auth/SessionContext';
import { LoginScreen } from '../screens/LoginScreen';

export default function LoginRoute() {
  const { token } = useSession();
  if (token) return <Redirect href="/bookings" />;
  return <LoginScreen />;
}
