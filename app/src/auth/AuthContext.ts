import { createContext, useContext } from 'react';
import type { Profile } from '../data/types';

export type AuthStatus = 'loading' | 'signedOut' | 'signedIn';

export interface AuthValue {
  status: AuthStatus;
  profile: Profile | null;
  /** Why the last session ended ('idle', 'inactive'), shown on the login screen. */
  endReason: string | null;
  signInOwner(email: string, password: string): Promise<void>;
  signInPin(username: string, pin: string): Promise<void>;
  signOut(reason?: string): Promise<void>;
  /** Signed in without internet: the server checks the PIN now. */
  confirmPin(pin: string): Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
