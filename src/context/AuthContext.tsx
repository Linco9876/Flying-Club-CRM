import { readEmergencyContact } from '../utils/memberProfileReadFields';
import { mergeVerifiedVisitorHistory } from '../lib/mergeVerifiedVisitorHistory';
import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { supabase } from '../lib/supabase';
import { User, UserRole } from '../types';
import { detachPwaPushSubscription } from '../utils/pushNotifications';

interface AuthContextType {
  user: User | null;
  login: (email: string, password: string) => Promise<{ success: boolean; error?: string }>;
  logout: () => Promise<void>;
  refreshUser: () => Promise<void>;
  isLoading: boolean;
}

const AuthContext = createContext<AuthContextType | undefined>(undefined);

export const useAuth = () => {
  const context = useContext(AuthContext);
  if (context === undefined) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return context;
};

const withTimeout = <T,>(promise: PromiseLike<T>, timeoutMs: number): Promise<T> => {
  return Promise.race([
    Promise.resolve(promise),
    new Promise<T>((_, reject) =>
      setTimeout(() => reject(new Error('Operation timed out')), timeoutMs)
    )
  ]);
};

const NETWORK_LOGIN_ERROR = 'No internet connection detected. Please check your connection and try signing in again.';
const CONNECTION_LOGIN_ERROR = 'The CRM could not reach the login server. Please check your internet connection and try again.';

const isNetworkError = (error: unknown) => {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return true;

  const name = error && typeof error === 'object' && 'name' in error ? String((error as { name?: unknown }).name || '') : '';
  const message = error instanceof Error ? error.message : String(error || '');
  const status = error && typeof error === 'object' && 'status' in error ? Number((error as { status?: unknown }).status) : undefined;

  return status === 0
    || /fetch|network|offline|internet|failed to fetch|load failed|networkerror|operation timed out|timeout/i.test(`${name} ${message}`);
};

const loginConnectionMessage = (error?: unknown) =>
  typeof navigator !== 'undefined' && navigator.onLine === false
    ? NETWORK_LOGIN_ERROR
    : isNetworkError(error)
      ? CONNECTION_LOGIN_ERROR
      : null;

const fetchUserWithRetry = async (userId: string, maxRetries = 3, delay = 500): Promise<any> => {
  for (let i = 0; i < maxRetries; i++) {
    try {
      const [userResult, rolesResult] = await Promise.all([
        withTimeout(
          supabase
            .from('users')
            .select('*')
            .eq('id', userId)
            .maybeSingle(),
          5000
        ),
        withTimeout(
          supabase
            .from('user_roles')
            .select('role')
            .eq('user_id', userId),
          5000
        )
      ]);

      if (userResult.error) {
        console.error(`Error fetching user data (attempt ${i + 1}):`, userResult.error);
        if (i === maxRetries - 1) throw userResult.error;
      }

      if (rolesResult.error) {
        console.error(`Error fetching user roles (attempt ${i + 1}):`, rolesResult.error);
      }

      if (userResult.data) {
        const roles = (rolesResult.data?.map(r => r.role as UserRole) || []).filter(Boolean);
        const resolvedRoles = roles.length > 0 ? roles : [userResult.data.role as UserRole];
        return {
          ...userResult.data,
          role: getPrimaryRoleFromRoles(resolvedRoles),
          roles: resolvedRoles
        };
      }

      if (i < maxRetries - 1) {
        console.log(`User record not found, retrying in ${delay}ms...`);
        await new Promise(resolve => setTimeout(resolve, delay));
      }
    } catch (error) {
      console.error(`Fetch attempt ${i + 1} failed:`, error);
      if (i === maxRetries - 1) throw error;
      await new Promise(resolve => setTimeout(resolve, delay));
    }
  }
  return null;
};

const getPrimaryRoleFromRoles = (roles: UserRole[]): UserRole =>
  roles.includes('admin') ? 'admin'
    : roles.includes('senior_instructor') ? 'senior_instructor'
    : roles.includes('instructor') ? 'instructor'
    : roles.includes('pilot') ? 'pilot'
    : 'student';

// Only called after signInWithPassword succeeds, never on token refresh or
// session hydration. Refetch so the UI uses the persisted account state.
const fetchSignedInUser = async (userId: string) => {
  const profile = await fetchUserWithRetry(userId);
  if (!profile || profile.is_active !== false) return profile;
  const { error } = await supabase.functions.invoke('invite-user', {
    body: { action: 'restore_archived_account' },
  });
  if (error) throw error;
  const restored = await fetchUserWithRetry(userId);
  if (!restored || restored.is_active === false) throw new Error('Account restoration could not be confirmed.');
  return restored;
};

const isPasswordRecoveryRoute = (): boolean => {
  if (typeof window === 'undefined') return false;
  const hashParams = new URLSearchParams(window.location.hash.replace(/^#/, ''));
  const searchParams = new URLSearchParams(window.location.search);
  const linkType = hashParams.get('type') || searchParams.get('type');
  return window.location.pathname === '/reset-password' || linkType === 'recovery' || linkType === 'invite';
};

const mapUserData = (userData: any): User => ({
  id: userData.id,
  email: userData.email,
  name: userData.name,
  role: getPrimaryRoleFromRoles(userData.roles && userData.roles.length > 0 ? userData.roles : [userData.role]),
  roles: userData.roles,
  phone: userData.phone,
  mobilePhone: userData.mobile_phone,
  homePhone: userData.home_phone,
  workPhone: userData.work_phone,
  address: userData.address,
  dateOfBirth: userData.date_of_birth ? new Date(userData.date_of_birth) : undefined,
  emergencyContactUpdatedAt: userData.emergency_contact_updated_at || undefined,
  emergencyContact: readEmergencyContact(userData),
  preferredAircraftId: userData.preferred_aircraft_id,
  avatar: userData.avatar_url,
  coverPhoto: userData.cover_url,
  isActive: userData.is_active ?? true,
  portalAccessScope: userData.portal_access_scope || 'full'
});

export const AuthProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [user, setUser] = useState<User | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const passwordLoginInProgress = useRef(false);

  useEffect(() => {
    if (!user?.id || user.portalAccessScope === 'guest_placeholder') return;
    void mergeVerifiedVisitorHistory(user.id).catch(error => {
      console.error('Verified visitor history merge needs review:', error);
    });
  }, [user?.id, user?.email]);


  useEffect(() => {
    let mounted = true;

    const initAuth = async () => {
      try {
        const sessionResult = await withTimeout(
          supabase.auth.getSession(),
          10000
        );

        if (sessionResult.error) {
          console.error('Error getting session:', sessionResult.error);
          if (mounted) setIsLoading(false);
          return;
        }

        const session = sessionResult.data.session;

        if (session?.user && mounted) {
          if (isPasswordRecoveryRoute()) {
            setIsLoading(false);
            return;
          }

          try {
            const userData = await fetchUserWithRetry(session.user.id);

            if (userData && mounted) {
              if (userData.is_active === false) {
                console.warn('Archived user session attempted to load:', session.user.id);
                await supabase.auth.signOut();
              } else {
                setUser(mapUserData(userData));
              }
            } else {
              console.warn('User session exists but no user record found after retries');
              await supabase.auth.signOut();
            }
          } catch (error) {
            console.error('Error fetching user data:', error);
          }
        }
      } catch (error) {
        console.error('Error initializing auth:', error);
      } finally {
        if (mounted) setIsLoading(false);
      }
    };

    const initTimeout = setTimeout(() => {
      if (mounted) {
        console.error('Auth initialization timed out');
        setIsLoading(false);
      }
    }, 20000);

    initAuth().finally(() => {
      clearTimeout(initTimeout);
    });

    const { data: { subscription } } = supabase.auth.onAuthStateChange((event, session) => {
      if (!mounted) return;

      // Token refresh and initial session restore — do nothing, initAuth handles startup
      if (event === 'TOKEN_REFRESHED' || event === 'INITIAL_SESSION') {
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        setIsLoading(false);
        if (window.location.pathname !== '/reset-password') {
          const params = new URLSearchParams(window.location.search);
          const voucherCode = params.get('voucherCode') || params.get('code');
          const resetParams = new URLSearchParams({ type: 'recovery' });
          if (voucherCode) resetParams.set('voucherCode', voucherCode);
          window.location.replace(`/reset-password?${resetParams.toString()}`);
        }
        return;
      }

      if (event === 'SIGNED_OUT') {
        setUser(null);
        setIsLoading(false);
        return;
      }

      // Only respond to a genuine new sign-in (e.g. from the login form)
      // If initAuth already set the user for this session, skip to avoid a double-load flash
      if (event === 'SIGNED_IN' && session?.user) {
        // The login method restores archived profiles before publishing user
        // state; this concurrent listener must not sign that session out.
        if (passwordLoginInProgress.current) return;
        if (isPasswordRecoveryRoute()) {
          setIsLoading(false);
          return;
        }

        (async () => {
          // Use a ref-free check: if user state is null it means initAuth hasn't finished
          // or this is a fresh login. Either way, fetch without flashing isLoading.
          try {
            const userData = await fetchUserWithRetry(session.user.id);
            if (userData && mounted) {
              if (userData.is_active === false) {
                await supabase.auth.signOut();
                setUser(null);
                return;
              }
              setUser(prev => {
                // Only update if we don't have this user already
                if (prev?.id === userData.id) return prev;
                return mapUserData(userData);
              });
            }
          } catch (error) {
            console.error('Error fetching user in auth change:', error);
          }
        })();
      }
    });

    return () => {
      mounted = false;
      clearTimeout(initTimeout);
      subscription.unsubscribe();
    };
  }, []);

  const login = async (email: string, password: string): Promise<{ success: boolean; error?: string }> => {
    passwordLoginInProgress.current = true;
    setIsLoading(true);
    try {
      const offlineMessage = loginConnectionMessage();
      if (offlineMessage) {
        setIsLoading(false);
        return { success: false, error: offlineMessage };
      }

      const { data, error } = await supabase.auth.signInWithPassword({
        email: email.trim().toLowerCase(),
        password
      });

      if (error) {
        console.error('Login error:', error.message);
        setIsLoading(false);
        const connectionMessage = loginConnectionMessage(error);
        if (connectionMessage) {
          return { success: false, error: connectionMessage };
        }
        return { success: false, error: 'Invalid email or password. Please check your credentials and try again.' };
      }

      if (data.user) {
        try {
          const userData = await fetchSignedInUser(data.user.id);

          if (userData) {
            setUser(mapUserData(userData));
            setIsLoading(false);
            return { success: true };
          } else {
            console.error('User profile not found for authenticated user:', data.user.id, data.user.email);
            await supabase.auth.signOut();
            setIsLoading(false);
            return {
              success: false,
              error: `Password accepted, but no CRM profile was found for ${data.user.email || email.trim()}. Ask an admin to check this user's profile/role record.`
            };
          }
        } catch (error) {
          console.error('Error fetching user profile:', error);
          await supabase.auth.signOut();
          setIsLoading(false);
          const connectionMessage = loginConnectionMessage(error);
          if (connectionMessage) {
            return {
              success: false,
              error: 'Password accepted, but the CRM profile could not be loaded because the internet connection dropped. Please reconnect and try again.'
            };
          }
          return {
            success: false,
            error: 'Password accepted, but the CRM profile could not be loaded. Please try again or ask an admin to check this user profile.'
          };
        }
      }

      setIsLoading(false);
      return { success: false, error: 'Login did not return a user session. Please try again.' };
    } catch (error) {
      console.error('Login error:', error);
      setIsLoading(false);
      const connectionMessage = loginConnectionMessage(error);
      return { success: false, error: connectionMessage || 'An error occurred during login. Please try again.' };
    } finally {
      passwordLoginInProgress.current = false;
    }
  };

  const logout = async () => {
    try {
      await detachPwaPushSubscription('portal');
    } catch (error) {
      console.warn('Could not detach this device from phone notifications during sign out', error);
    }
    await supabase.auth.signOut();
    setUser(null);
    window.history.replaceState(null, '', '/');
  };

  const refreshUser = async () => {
    const { data } = await supabase.auth.getUser();
    if (!data.user) return;
    const userData = await fetchUserWithRetry(data.user.id);
    if (userData) { setUser(mapUserData(userData)); window.dispatchEvent(new Event('bfc:member-profile-updated')); }
  };

  return (
    <AuthContext.Provider value={{ user, login, logout, refreshUser, isLoading }}>
      {children}
    </AuthContext.Provider>
  );
};
