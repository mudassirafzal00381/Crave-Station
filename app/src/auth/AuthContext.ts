import { createContext, useContext } from 'react';
import type { Profile } from '../data/types';

/** code: the code of the authenticator app is missing. setup: the owner has no authenticator app yet. */
export type AuthStatus = 'loading' | 'signedOut' | 'code' | 'setup' | 'signedIn';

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
  /** After the second step: asks the server again what this session may do. */
  recheck(): Promise<void>;
}

export const AuthContext = createContext<AuthValue | null>(null);

export function useAuth(): AuthValue {
  const v = useContext(AuthContext);
  if (!v) throw new Error('useAuth outside AuthProvider');
  return v;
}
