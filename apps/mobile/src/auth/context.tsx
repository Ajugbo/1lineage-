import * as SecureStore from "expo-secure-store";
import { createContext, useCallback, useContext, useEffect, useMemo, useState } from "react";
import { Platform } from "react-native";
import type { PropsWithChildren } from "react";

type User = { id: string; email: string; displayName: string };
type Family = { id: string; name: string };
type AuthResponse = { accessToken: string; refreshToken?: string; user: User };
type AuthContextValue = {
  accessToken: string | null;
  user: User | null;
  familyId: string | null;
  families: Family[];
  loading: boolean;
  sessionError: string | null;
  signIn: (idToken: string, inviteToken?: string) => Promise<void>;
  signOut: () => Promise<void>;
  request: (path: string, init?: RequestInit) => Promise<Response>;
  refreshFamilies: () => Promise<void>;
  selectFamily: (id: string) => void;
};

const AuthContext = createContext<AuthContextValue | null>(null);
const ACCESS_KEY = "1lineage.access-token";
const REFRESH_KEY = "1lineage.refresh-token";
const API_URL = process.env.EXPO_PUBLIC_API_URL;

async function readValue(key: string) {
  if (Platform.OS === "web") return window.sessionStorage.getItem(key);
  return SecureStore.getItemAsync(key);
}

async function writeValue(key: string, value: string | null) {
  if (Platform.OS === "web") {
    if (value) window.sessionStorage.setItem(key, value);
    else window.sessionStorage.removeItem(key);
    return;
  }
  if (value) await SecureStore.setItemAsync(key, value);
  else await SecureStore.deleteItemAsync(key);
}

export function AuthProvider({ children }: PropsWithChildren) {
  const [accessToken, setAccessToken] = useState<string | null>(null);
  const [refreshToken, setRefreshToken] = useState<string | null>(null);
  const [user, setUser] = useState<User | null>(null);
  const [familyId, setFamilyId] = useState<string | null>(null);
  const [families, setFamilies] = useState<Family[]>([]);
  const [loading, setLoading] = useState(true);
  const [sessionError, setSessionError] = useState<string | null>(null);

  const loadFamilies = useCallback(async (token: string) => {
    const response = await fetch(`${API_URL}/families`, {
      headers: { authorization: `Bearer ${token}` },
      credentials: "include",
    });
    if (!response.ok) throw new Error("Could not load family membership");
    const data = (await response.json()) as { families: Family[] };
    setFamilies(data.families);
    setFamilyId(data.families[0]?.id ?? null);
  }, []);

  const signIn = useCallback(async (idToken: string, inviteToken?: string) => {
    if (!API_URL) throw new Error("Set EXPO_PUBLIC_API_URL before signing in");
    const response = await fetch(`${API_URL}/auth/google`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      credentials: "include",
      body: JSON.stringify({
        idToken,
        platform: Platform.OS === "web" ? "web" : Platform.OS === "ios" ? "ios" : "android",
        ...(inviteToken ? { inviteToken } : {}),
      }),
    });
    if (!response.ok) throw new Error("Google sign-in failed");
    const result = (await response.json()) as AuthResponse;
    await writeValue(ACCESS_KEY, result.accessToken);
    if (result.refreshToken) await writeValue(REFRESH_KEY, result.refreshToken);
    setAccessToken(result.accessToken);
    setRefreshToken(result.refreshToken ?? null);
    setUser(result.user);
    await loadFamilies(result.accessToken);
  }, [loadFamilies]);

  const signOut = useCallback(async () => {
    if (refreshToken || Platform.OS === "web") {
      await fetch(`${API_URL}/auth/logout`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        credentials: "include",
        body: JSON.stringify(refreshToken ? { refreshToken } : {}),
      });
    }
    await Promise.all([writeValue(ACCESS_KEY, null), writeValue(REFRESH_KEY, null)]);
    setAccessToken(null);
    setRefreshToken(null);
    setUser(null);
    setFamilyId(null);
    setFamilies([]);
  }, [refreshToken]);

  const request = useCallback(
    async (path: string, init: RequestInit = {}) => {
      if (!API_URL) throw new Error("Set EXPO_PUBLIC_API_URL before using the app");
      const headers = new Headers(init.headers);
      if (accessToken) headers.set("authorization", `Bearer ${accessToken}`);
      if (init.body && !headers.has("content-type")) {
        headers.set("content-type", "application/json");
      }
      return fetch(`${API_URL}${path}`, {
        ...init,
        headers,
        credentials: "include",
      });
    },
    [accessToken],
  );

  const refreshFamilies = useCallback(async () => {
    if (accessToken) await loadFamilies(accessToken);
  }, [accessToken, loadFamilies]);

  const selectFamily = useCallback(
    (id: string) => {
      if (families.some((family) => family.id === id)) setFamilyId(id);
    },
    [families],
  );

  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const [storedAccess, storedRefresh] = await Promise.all([
          readValue(ACCESS_KEY),
          readValue(REFRESH_KEY),
        ]);
        if (!active) return;
        if (storedAccess) {
          setAccessToken(storedAccess);
          setRefreshToken(storedRefresh);
          const response = await fetch(`${API_URL}/me`, {
            headers: { authorization: `Bearer ${storedAccess}` },
            credentials: "include",
          });
          if (response.ok) {
            const data = (await response.json()) as { user: User };
            if (!active) return;
            setUser(data.user);
            await loadFamilies(storedAccess);
          } else if (storedRefresh || Platform.OS === "web") {
            const refreshed = await fetch(`${API_URL}/auth/refresh`, {
              method: "POST",
              headers: { "content-type": "application/json" },
              credentials: "include",
              body: JSON.stringify({ refreshToken: storedRefresh }),
            });
            if (refreshed.ok) {
              const tokenData = (await refreshed.json()) as { accessToken: string; refreshToken?: string };
              await writeValue(ACCESS_KEY, tokenData.accessToken);
              if (tokenData.refreshToken) await writeValue(REFRESH_KEY, tokenData.refreshToken);
              if (!active) return;
              setAccessToken(tokenData.accessToken);
              setRefreshToken(tokenData.refreshToken ?? null);
              const userResponse = await fetch(`${API_URL}/me`, {
                headers: { authorization: `Bearer ${tokenData.accessToken}` },
                credentials: "include",
              });
              if (userResponse.ok) {
                const userData = (await userResponse.json()) as { user: User };
                if (!active) return;
                setUser(userData.user);
                await loadFamilies(tokenData.accessToken);
              }
            } else {
              await Promise.all([writeValue(ACCESS_KEY, null), writeValue(REFRESH_KEY, null)]);
            }
          }
        }
      } catch (error) {
        console.error("Could not restore the previous session", error);
        if (active) {
          setAccessToken(null);
          setRefreshToken(null);
          setUser(null);
          setSessionError("Your saved session could not be restored. Please sign in again.");
        }
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => {
      active = false;
    };
  }, [loadFamilies]);

  const value = useMemo(
    () => ({
      accessToken,
      user,
      familyId,
      families,
      loading,
      sessionError,
      signIn,
      signOut,
      request,
      refreshFamilies,
      selectFamily,
    }),
    [accessToken, user, familyId, families, loading, sessionError, signIn, signOut, request, refreshFamilies, selectFamily],
  );
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthProvider");
  return context;
}
