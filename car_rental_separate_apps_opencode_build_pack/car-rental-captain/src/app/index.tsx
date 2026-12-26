import { Redirect } from 'expo-router';
import { useSession } from '../auth/SessionContext';

export default function Index() {
  const { onboarded, token, rider } = useSession();
  if (!onboarded) return <Redirect href="/(auth)/welcome" />;
  if (!token) return <Redirect href="/(auth)/phone" />;

  const ob = rider?.onboarding;
  if (ob) {
    if (ob.profileComplete === false) return <Redirect href="/(auth)/profile-setup" />;
    if (ob.vehicleComplete === false) return <Redirect href="/vehicles" />;
    if (ob.documentsComplete === false) return <Redirect href="/documents" />;
    if (ob.kycComplete === false) return <Redirect href="/kyc" />;
  }

  return <Redirect href="/(tabs)/home" />;
}
