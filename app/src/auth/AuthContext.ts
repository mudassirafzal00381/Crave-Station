import { createContext, useContext } from 'react';
import type { Profile } from '../data/types';

/** code: this account has an authenticator app and its code is missing. */
export type AuthStatus = 'loading' | 'signedOut' | 'code' | 'signedIn';

export interface AuthValue {
  status: AuthStatus;
  profile: Profile | null;
  /** Why the last session ended ('idle', 'inactive'), shown on the login screen. */
  endReason: string | null;
  signInOwner(username: string, password: string): Promise<void>;
  signInPin(username: string, pin: string): Promise<void>;
  signOut(reason?: string): Promise<void>;
  /** Signed in without internet: the server checks the PIN now. */
  confirmPin(pin: string): Promise<void>;
  /** After the second step: asks the server again what this session may do. */
  recheck(): Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
