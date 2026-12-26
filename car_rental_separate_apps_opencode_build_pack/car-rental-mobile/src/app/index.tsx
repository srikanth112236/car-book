import { Redirect } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { useSession } from '../auth/SessionContext';

export const CUSTOMER_ONBOARDED_KEY = 'wh_customer_onboarded';

export default function Index() {
  const { token } = useSession();
  const [checked, setChecked] = useState(Boolean(token));
  const [onboarded, setOnboarded] = useState(false);

  useEffect(() => {
    if (token) return;
    let active = true;
    void SecureStore.getItemAsync(CUSTOMER_ONBOARDED_KEY)
      .then((val) => {
        if (!active) return;
        setOnboarded(val === '1');
        setChecked(true);
      })
      .catch(() => {
        if (!active) return;
        setOnboarded(true);
        setChecked(true);
      });
    return () => {
      active = false;
    };
  }, [token]);

  if (token) return <Redirect href="/(tabs)/home" />;
  if (!checked) return null;
  return <Redirect href={onboarded ? '/login' : '/(auth)/welcome'} />;
}
