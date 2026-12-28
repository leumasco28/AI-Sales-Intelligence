import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import { request, tokenStore } from '../services/api';
import type { AuthResponse, MembershipSummary, SessionUser } from '../types';

const USER_KEY = 'aisi.user';
const MEMBERSHIPS_KEY = 'aisi.memberships';
const ORG_KEY = 'aisi.activeOrganizationId';

interface RegisterPayload {
  email: string;
  password: string;
  fullName?: string;
  organizationName?: string;
}

interface AuthContextValue {
  user: SessionUser | null;
  memberships: MembershipSummary[];
  activeOrganizationId: string | null;
  loading: boolean;
  login: (email: string, password: string) => Promise<void>;
  register: (payload: RegisterPayload) => Promise<void>;
  logout: () => Promise<void>;
  selectOrganization: (organizationId: string) => void;
  refreshMemberships: () => Promise<void>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

function readStored<T>(key: string): T | null {
  const raw = localStorage.getItem(key);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function persist(key: string, value: unknown): void {
  localStorage.setItem(key, JSON.stringify(value));
}

export function AuthProvider({ children }: { children: ReactNode }): JSX.Element {
  const [user, setUser] = useState<SessionUser | null>(() => readStored<SessionUser>(USER_KEY));
  const [memberships, setMemberships] = useState<MembershipSummary[]>(
    () => readStored<MembershipSummary[]>(MEMBERSHIPS_KEY) ?? [],
  );
  const [activeOrganizationId, setActiveOrganizationId] = useState<string | null>(
    () => localStorage.getItem(ORG_KEY),
  );
  const [loading, setLoading] = useState(true);

  const applySession = useCallback((data: AuthResponse) => {
    tokenStore.set(data.accessToken, data.refreshToken);
    setUser(data.user);
    setMemberships(data.memberships);
    persist(USER_KEY, data.user);
    persist(MEMBERSHIPS_KEY, data.memberships);

    const previous = localStorage.getItem(ORG_KEY);
    const stillMember = data.memberships.some((m) => m.organizationId === previous);
    const next = stillMember ? previous : (data.memberships[0]?.organizationId ?? null);
    setActiveOrganizationId(next);
    if (next) localStorage.setItem(ORG_KEY, next);
    else localStorage.removeItem(ORG_KEY);
  }, []);

  const clearSession = useCallback(() => {
    tokenStore.clear();
    localStorage.removeItem(USER_KEY);
    localStorage.removeItem(MEMBERSHIPS_KEY);
    localStorage.removeItem(ORG_KEY);
    setUser(null);
    setMemberships([]);
    setActiveOrganizationId(null);
  }, []);

  // Restaura la sesión al cargar la aplicación.
  useEffect(() => {
    let cancelled = false;

    async function restore(): Promise<void> {
      if (!tokenStore.access) {
        setLoading(false);
        return;
      }
      try {
        const profile = await request<{ user: SessionUser; memberships: MembershipSummary[] }>('/auth/me');
        if (cancelled) return;
        setUser(profile.user);
        setMemberships(profile.memberships);
        persist(USER_KEY, profile.user);
        persist(MEMBERSHIPS_KEY, profile.memberships);
        const stored = localStorage.getItem(ORG_KEY);
        if (!stored || !profile.memberships.some((m) => m.organizationId === stored)) {
          const next = profile.memberships[0]?.organizationId ?? null;
          setActiveOrganizationId(next);
          if (next) localStorage.setItem(ORG_KEY, next);
        }
      } catch {
        if (!cancelled) clearSession();
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void restore();
    return () => {
      cancelled = true;
    };
  }, [clearSession]);

  const login = useCallback(
    async (email: string, password: string) => {
      const data = await request<AuthResponse>('/auth/login', {
        method: 'POST',
        body: { email, password },
        auth: false,
      });
      applySession(data);
    },
    [applySession],
  );

  const register = useCallback(
    async (payload: RegisterPayload) => {
      const data = await request<AuthResponse>('/auth/register', {
        method: 'POST',
        body: payload,
        auth: false,
      });
      applySession(data);
    },
    [applySession],
  );

  const logout = useCallback(async () => {
    const refreshToken = tokenStore.refresh;
    if (refreshToken) {
      try {
        await request<void>('/auth/logout', {
          method: 'POST',
          body: { refreshToken },
          auth: false,
        });
      } catch {
        // El cierre local es suficiente aunque el servidor no responda.
      }
    }
    clearSession();
  }, [clearSession]);

  const selectOrganization = useCallback((organizationId: string) => {
    setActiveOrganizationId(organizationId);
    localStorage.setItem(ORG_KEY, organizationId);
  }, []);

  const refreshMemberships = useCallback(async () => {
    const profile = await request<{ user: SessionUser; memberships: MembershipSummary[] }>('/auth/me');
    setMemberships(profile.memberships);
    persist(MEMBERSHIPS_KEY, profile.memberships);
  }, []);

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      memberships,
      activeOrganizationId,
      loading,
      login,
      register,
      logout,
      selectOrganization,
      refreshMemberships,
    }),
    [
      user,
      memberships,
      activeOrganizationId,
      loading,
      login,
      register,
      logout,
      selectOrganization,
      refreshMemberships,
    ],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  const context = useContext(AuthContext);
  if (!context) throw new Error('useAuth debe usarse dentro de AuthProvider');
  return context;
}
