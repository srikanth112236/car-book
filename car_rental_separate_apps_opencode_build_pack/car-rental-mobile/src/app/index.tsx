import { Redirect } from 'expo-router';
import { useSession } from '../auth/SessionContext';

export default function Index() {
  const { token } = useSession();
  return <Redirect href={token ? '/bookings' : '/login'} />;
}
