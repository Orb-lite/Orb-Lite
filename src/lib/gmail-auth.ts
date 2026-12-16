import * as React from "react";
import type { User } from "firebase/auth";
import firebaseConfig from "../../firebase-applet-config.json";

export const GMAIL_SCOPES = ["https://www.googleapis.com/auth/gmail.send"] as const;

// Almacenamiento estricto en memoria (nunca en localStorage ni sessionStorage)
let isSigningIn = false;
let cachedAccessToken: string | null = null;

async function loadFirebaseAuth() {
  const [{ getApp, getApps, initializeApp }, authMod] = await Promise.all([
    import("firebase/app"),
    import("firebase/auth"),
  ]);
  const app = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);
  const auth = authMod.getAuth(app);
  return { auth, authMod };
}

export async function initGmailAuth(
  onAuthSuccess?: (user: User, token: string) => void,
  onAuthFailure?: () => void,
): Promise<() => void> {
  if (typeof window === "undefined") return () => {};
  const { auth, authMod } = await loadFirebaseAuth();
  return authMod.onAuthStateChanged(auth, (user: User | null) => {
    if (user) {
      if (cachedAccessToken) {
        onAuthSuccess?.(user, cachedAccessToken);
      } else if (!isSigningIn) {
        cachedAccessToken = null;
        onAuthFailure?.();
      }
    } else {
      cachedAccessToken = null;
      onAuthFailure?.();
    }
  });
}

export async function googleGmailSignIn(): Promise<{ user: User; accessToken: string } | null> {
  const { auth, authMod } = await loadFirebaseAuth();
  const provider = new authMod.GoogleAuthProvider();
  for (const scope of GMAIL_SCOPES) {
    provider.addScope(scope);
  }
  provider.setCustomParameters({ prompt: "select_account" });

  try {
    isSigningIn = true;
    const result = await authMod.signInWithPopup(auth, provider);
    const credential = authMod.GoogleAuthProvider.credentialFromResult(result);
    if (!credential?.accessToken) {
      throw new Error("No se obtuvo el token de acceso de Google.");
    }
    cachedAccessToken = credential.accessToken;
    return { user: result.user, accessToken: cachedAccessToken };
  } finally {
    isSigningIn = false;
  }
}

export function getGmailAccessToken(): string | null {
  return cachedAccessToken;
}

export function clearGmailAccessToken(): void {
  cachedAccessToken = null;
}

export async function logoutGmailAuth(): Promise<void> {
  cachedAccessToken = null;
  if (typeof window === "undefined") return;
  const { auth } = await loadFirebaseAuth();
  await auth.signOut();
}

export function useGmailAuth() {
  const [isCheckingAuth, setIsCheckingAuth] = React.useState(true);
  const [needsAuth, setNeedsAuth] = React.useState(true);
  const [token, setToken] = React.useState<string | null>(() => getGmailAccessToken());
  const [user, setUser] = React.useState<User | null>(null);
  const [isLoggingIn, setIsLoggingIn] = React.useState(false);
  const [authNotice, setAuthNotice] = React.useState<string | null>(null);

  React.useEffect(() => {
    let active = true;
    let unsub: (() => void) | undefined;

    void initGmailAuth(
      (signedInUser, accessToken) => {
        if (!active) return;
        setUser(signedInUser);
        setToken(accessToken);
        setNeedsAuth(false);
        setIsCheckingAuth(false);
      },
      () => {
        if (!active) return;
        setUser(null);
        setToken(null);
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      },
    )
      .then((cleanup) => {
        if (!active) cleanup();
        else unsub = cleanup;
      })
      .catch(() => {
        if (!active) return;
        setNeedsAuth(true);
        setIsCheckingAuth(false);
      });

    return () => {
      active = false;
      unsub?.();
    };
  }, []);

  const signIn = React.useCallback(async () => {
    setIsLoggingIn(true);
    setAuthNotice(null);
    try {
      const res = await googleGmailSignIn();
      if (res) {
        setUser(res.user);
        setToken(res.accessToken);
        setNeedsAuth(false);
        return res;
      }
      return null;
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : "Inicio de sesión cancelado o bloqueado. Permite las ventanas emergentes e intenta de nuevo.";
      setAuthNotice(msg);
      return null;
    } finally {
      setIsLoggingIn(false);
    }
  }, []);

  const invalidateToken = React.useCallback((notice?: string) => {
    clearGmailAccessToken();
    setToken(null);
    setNeedsAuth(true);
    if (notice) setAuthNotice(notice);
  }, []);

  const signOut = React.useCallback(async () => {
    await logoutGmailAuth();
    setUser(null);
    setToken(null);
    setNeedsAuth(true);
    setAuthNotice(null);
  }, []);

  return {
    isCheckingAuth,
    needsAuth,
    token,
    user,
    isLoggingIn,
    authNotice,
    signIn,
    signOut,
    invalidateToken,
  };
}
