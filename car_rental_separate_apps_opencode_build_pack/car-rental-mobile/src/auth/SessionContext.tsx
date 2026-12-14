import { createContext, useCallback, useContext, useMemo, useState, type ReactNode } from 'react';
import { api, setAccessToken } from '../api/client';

export type SessionUser = {
  _id: string;
  name?: string;
  email?: string;
  role?: string;
  companyId?: string;
};

type SessionState = {
  token: string | null;
  user: SessionUser | null;
  signIn: (email: string, password: string, companyId?: string) => Promise<void>;
  signOut: () => void;
};

const SessionContext = createContext<SessionState | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<SessionUser | null>(null);

  const signIn = useCallback(async (email: string, password: string, companyId?: string) => {
    const data = await api<{ accessToken?: string; user?: SessionUser; requiresWorkspaceSelection?: boolean }>(
      '/auth/login',
      { method: 'POST', body: { email, password, ...(companyId ? { companyId } : {}) } },
    );
    if (data.requiresWorkspaceSelection) {
      throw new Error('This account belongs to several workspaces. Enter the company ID to continue.');
    }
    if (!data.accessToken) throw new Error('Sign-in failed');
    setAccessToken(data.accessToken);
    setToken(data.accessToken);
    setUser(data.user ?? null);
  }, []);

  const signOut = useCallback(() => {
    setAccessToken(null);
    setToken(null);
    setUser(null);
  }, []);

  const value = useMemo(() => ({ token, user, signIn, signOut }), [token, user, signIn, signOut]);
  return <SessionContext.Provider value={value}>{children}</SessionContext.Provider>;
}

export function useSession(): SessionState {
  const context = useContext(SessionContext);
  if (!context) throw new Error('useSession must be used inside SessionProvider');
  return context;
}
