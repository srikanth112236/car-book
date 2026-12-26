import { Redirect } from 'expo-router';
import { useSession } from '../auth/SessionContext';
import { LoginScreen } from '../screens/LoginScreen';

export default function LoginRoute() {
  const { ready, token } = useSession();
  if (ready && token) return <Redirect href="/(tabs)/home" />;
  return <LoginScreen />;
}
